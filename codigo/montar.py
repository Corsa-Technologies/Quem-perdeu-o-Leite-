"""Monta o painel a partir dos CSVs da base.

Uso:
    python montar.py CAMINHO_DA_PASTA_COM_OS_CSVS

Lê fazendas.csv, cargas.csv, coletas.csv, eventos_antibiotico.csv e parametros.csv,
guarda só as colunas que o rastreamento usa e gera ../quem-perdeu-o-leite.html,
um arquivo único que abre com dois cliques no navegador, sem internet.

A limpeza da base (datas impossíveis, referências órfãs, conversão de kg para litro)
NÃO é feita aqui: ela acontece em rastreamento.js, na função montarBase.
"""
import base64
import csv
import json
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent

COLUNAS = {
    "fazendas": ("fazendas.csv", ["fazenda_id", "produtor_id", "nome_fazenda", "tanque_id"]),
    "cargas": ("cargas.csv", ["carga_id", "data", "caminhao_id", "viagem_no_dia", "lavagem_antes", "silo_id", "hora_descarga"]),
    "coletas": ("coletas.csv", ["coleta_id", "data", "fazenda_id", "tanque_id", "volume", "unidade", "carga_id"]),
    "eventos": ("eventos_antibiotico.csv", ["evento_id", "data_deteccao", "fazenda_id", "principio_ativo", "resultado"]),
    "parametros": ("parametros.csv", ["parametro", "valor", "unidade"]),
}


def projetar(caminho, colunas):
    with open(caminho, encoding="utf-8-sig", newline="") as f:
        linhas = list(csv.DictReader(f, delimiter=";"))
    saida = [";".join(colunas)]
    saida += [";".join((linha[c] or "").strip() for c in colunas) for linha in linhas]
    return "\n".join(saida)


def main():
    if len(sys.argv) != 2:
        sys.exit("Uso: python montar.py CAMINHO_DA_PASTA_COM_OS_CSVS")
    base = Path(sys.argv[1])
    dados = {nome: projetar(base / arquivo, colunas) for nome, (arquivo, colunas) in COLUNAS.items()}
    dados_json = json.dumps(dados, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

    painel = (AQUI / "painel.html").read_text(encoding="utf-8")
    nucleo = (AQUI / "rastreamento.js").read_text(encoding="utf-8")
    fonte = base64.b64encode((AQUI / "archivo.woff2").read_bytes()).decode("ascii")
    final = painel.replace("__FONTE__", fonte).replace("__CORE__", nucleo).replace("__DADOS__", dados_json)

    destino = AQUI.parent / "quem-perdeu-o-leite.html"
    destino.write_text(final, encoding="utf-8")
    print(f"Gerado: {destino} ({len(final) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
