/* ===== Núcleo: leitura, limpeza e rastreamento ===== */
const KG_POR_LITRO = 1.032;
const ORDEM_VIA = ['origem', 'tanque', 'caminhao', 'silo', 'viagem2', 'silo2'];

function lerCSV(texto) {
  const linhas = texto.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.length);
  const cab = linhas[0].split(';');
  return linhas.slice(1).map(l => {
    const c = l.split(';'); const o = {};
    for (let i = 0; i < cab.length; i++) o[cab[i]] = (c[i] ?? '').trim();
    return o;
  });
}

function dataValida(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const a = +m[1], me = +m[2], d = +m[3];
  if (a < 1 || me < 1 || me > 12 || d < 1) return false;
  const t = new Date(Date.UTC(a, me - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === me - 1 && t.getUTCDate() === d;
}

function empilhar(mapa, chave, valor) {
  let v = mapa.get(chave);
  if (!v) { v = []; mapa.set(chave, v); }
  v.push(valor);
}

function montarBase(csv) {
  const limpeza = { fazendasOrfas: 0, cargasSemSilo: 0, coletasDataImpossivel: 0, coletasFazendaInexistente: 0, coletasEmKg: 0, coletasValidas: 0 };

  // D4: fazendas que apontam para produtor inexistente
  const fazendas = new Map();
  for (const f of lerCSV(csv.fazendas)) {
    if (f.produtor_id === 'P9999') { limpeza.fazendasOrfas++; continue; }
    fazendas.set(f.fazenda_id, f);
  }

  // D4: cargas sem silo
  const cargas = new Map();
  for (const g of lerCSV(csv.cargas)) {
    if (!g.silo_id) { limpeza.cargasSemSilo++; continue; }
    g.viagem = parseInt(g.viagem_no_dia, 10);
    cargas.set(g.carga_id, g);
  }

  const porFazendaDia = new Map();   // "F0150|2026-03-01" -> coleta
  const porTanqueDia = new Map();    // "TC012|2026-03-01" -> [coletas]
  const porCarga = new Map();        // "G000001" -> [coletas]
  const diasDaFazenda = new Map();   // "F0150" -> [datas]

  for (const c of lerCSV(csv.coletas)) {
    if (!dataValida(c.data)) { limpeza.coletasDataImpossivel++; continue; }          // D3
    if (!fazendas.has(c.fazenda_id)) { limpeza.coletasFazendaInexistente++; continue; } // D4
    if (!cargas.has(c.carga_id)) continue;                                            // D4 (carga descartada)
    let litros = parseFloat(c.volume);
    if (c.unidade.toUpperCase() === 'KG') { litros = litros / KG_POR_LITRO; limpeza.coletasEmKg++; } // D5
    c.litros = litros;
    limpeza.coletasValidas++;
    porFazendaDia.set(c.fazenda_id + '|' + c.data, c);
    empilhar(porTanqueDia, c.tanque_id + '|' + c.data, c);
    empilhar(porCarga, c.carga_id, c);
    empilhar(diasDaFazenda, c.fazenda_id, c.data);
  }
  for (const v of diasDaFazenda.values()) v.sort();

  const porSiloDia = new Map();      // "S4|2026-03-01" -> [cargas]
  const porCaminhaoDia = new Map();  // "C12|2026-03-01" -> [cargas]
  for (const g of cargas.values()) {
    empilhar(porSiloDia, g.silo_id + '|' + g.data, g);
    empilhar(porCaminhaoDia, g.caminhao_id + '|' + g.data, g);
  }
  for (const v of porSiloDia.values()) v.sort((a, b) => a.hora_descarga < b.hora_descarga ? -1 : a.hora_descarga > b.hora_descarga ? 1 : (a.carga_id < b.carga_id ? -1 : 1));

  const parametros = {};
  for (const p of lerCSV(csv.parametros)) parametros[p.parametro] = p.valor;
  const eventos = lerCSV(csv.eventos);

  return { fazendas, cargas, porFazendaDia, porTanqueDia, porCarga, diasDaFazenda, porSiloDia, porCaminhaoDia, eventos, limpeza, preco: parseFloat(parametros.preco_base_litro), parametros };
}

/* Rastreia a contaminação a partir de uma fazenda e de uma data.
   Devolve null quando a fazenda não entregou leite naquele dia. */
function rastrear(base, fazendaId, data) {
  const origem = base.porFazendaDia.get(fazendaId + '|' + data);
  if (!origem) return null;

  const atingidas = new Map(); // fazenda_id -> { coleta, via }
  const marcar = (coletas, via) => {
    for (const c of coletas || []) if (!atingidas.has(c.fazenda_id)) atingidas.set(c.fazenda_id, { coleta: c, via });
  };
  // Linha do tempo do silo: só as cargas que descarregaram a partir da carga suja são atingidas
  const propagarSilo = (carga, via) => {
    const fila = base.porSiloDia.get(carga.silo_id + '|' + carga.data) || [];
    return fila.map(g => {
      const coletas = base.porCarga.get(g.carga_id) || [];
      const suja = g.carga_id === carga.carga_id;
      const depois = g.hora_descarga >= carga.hora_descarga;
      if (depois) marcar(coletas, via);
      return { carga: g, fazendas: coletas.length, litros: coletas.reduce((s, c) => s + c.litros, 0), estado: suja ? 'suja' : depois ? 'atingida' : 'salva' };
    });
  };

  // Nível 1: mesmo tanque, mesmo dia
  marcar([origem], 'origem');
  marcar(base.porTanqueDia.get(origem.tanque_id + '|' + data), 'tanque');

  // Nível 2: mesmo caminhão (carga) e mesmo silo, da carga suja em diante
  const carga = base.cargas.get(origem.carga_id);
  marcar(base.porCarga.get(carga.carga_id), 'caminhao');
  const filaSilo = propagarSilo(carga, 'silo');

  // Nível 3 (bônus): viagem seguinte do mesmo caminhão, no mesmo dia, sem lavagem
  const segundas = [];
  for (const g of base.porCaminhaoDia.get(carga.caminhao_id + '|' + carga.data) || []) {
    if (g.viagem > carga.viagem && g.lavagem_antes === 'N') {
      marcar(base.porCarga.get(g.carga_id), 'viagem2');
      segundas.push({ carga: g, filaSilo: propagarSilo(g, 'silo2') });
    }
  }

  const lista = [...atingidas.entries()].map(([id, a]) => ({
    fazenda_id: id,
    nome: base.fazendas.get(id).nome_fazenda,
    tanque_id: a.coleta.tanque_id,
    carga_id: a.coleta.carga_id,
    litros: a.coleta.litros,
    via: a.via,
  })).sort((a, b) => ORDEM_VIA.indexOf(a.via) - ORDEM_VIA.indexOf(b.via) || b.litros - a.litros);

  const somar = filtro => {
    const sel = lista.filter(filtro);
    const litros = Math.round(sel.reduce((s, x) => s + x.litros, 0));
    return { fazendas: sel.length, litros, reais: Math.round(litros * base.preco * 100) / 100 };
  };
  const ehBonus = x => x.via === 'viagem2' || x.via === 'silo2';
  const porVia = {};
  for (const v of ORDEM_VIA) porVia[v] = somar(x => x.via === v);

  return {
    fazendaId, data, origem, carga, filaSilo, segundas, lista, porVia,
    nivel1: somar(x => x.via === 'origem' || x.via === 'tanque'),
    nivel2: somar(x => !ehBonus(x)),
    bonus: somar(ehBonus),
    total: somar(() => true),
    evento: base.eventos.find(e => e.fazenda_id === fazendaId && e.data_deteccao === data) || null,
  };
}

const CASOS_ABERTOS = [
  { evento: 'E001', fazenda: 'F0150', data: '2026-03-01', fazendas: 22, litros: 32977, reais: 80793.65 },
  { evento: 'E002', fazenda: 'F0202', data: '2026-03-03', fazendas: 29, litros: 38875, reais: 95243.75 },
  { evento: 'E003', fazenda: 'F0471', data: '2026-03-05', fazendas: 16, litros: 23592, reais: 57800.40 },
];
function conferirCasos(base) {
  return CASOS_ABERTOS.map(c => {
    const r = rastrear(base, c.fazenda, c.data);
    const ok = !!r && r.nivel2.fazendas === c.fazendas && r.nivel2.litros === c.litros && Math.abs(r.nivel2.reais - c.reais) < 0.005;
    return { ...c, ok };
  });
}
