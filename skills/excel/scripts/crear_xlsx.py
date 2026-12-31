#!/usr/bin/env python3
"""Crea un .xlsx desde JSON sin instalar nada. Uso: python3 crear_xlsx.py datos.json salida.xlsx"""
import datetime
import json
import re
import sys
import zipfile
from xml.sax.saxutils import escape, quoteattr

FORMATS = {"texto": 0, "entero": 1, "decimal": 2, "euro": 3, "dolar": 4, "porcentaje": 5, "fecha": 6}
CODES = ["General", "#,##0", "#,##0.00", '#,##0.00\\ "€"', '"$"#,##0.00', "0.0%", "dd/mm/yyyy"]
BAD = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f]")


def letters(n):
    out = ""
    while n:
        n, rest = divmod(n - 1, 26)
        out = chr(65 + rest) + out
    return out


def cell(ref, value, style):
    if value is None or value == "":
        return f'<c r="{ref}" s="{style}"/>'
    if isinstance(value, bool):
        return f'<c r="{ref}" s="{style}" t="b"><v>{int(value)}</v></c>'
    if isinstance(value, (int, float)):
        return f'<c r="{ref}" s="{style}"><v>{value}</v></c>'
    text = BAD.sub("", str(value))
    if text.startswith("=") and len(text) > 1:
        return f'<c r="{ref}" s="{style}"><f>{escape(text[1:])}</f></c>'
    if style % 7 == FORMATS["fecha"]:
        try:
            days = (datetime.date.fromisoformat(text[:10]) - datetime.date(1899, 12, 30)).days
            return f'<c r="{ref}" s="{style}"><v>{days}</v></c>'
        except ValueError:
            pass
    return f'<c r="{ref}" s="{style}" t="inlineStr"><is><t xml:space="preserve">{escape(text)}</t></is></c>'


def sheet_xml(sheet):
    columns = [c if isinstance(c, dict) else {"titulo": c} for c in sheet.get("columnas", [])]
    rows = sheet.get("filas", [])
    total = sheet.get("totales")
    count = max([len(columns)] + [len(r) for r in rows] + [1])
    columns += [{} for _ in range(count - len(columns))]
    styles = []
    for c in columns:
        name = c.get("formato", "texto")
        if name not in FORMATS:
            sys.exit(f"Formato desconocido: {name}. Usa: {', '.join(FORMATS)}")
        styles.append(FORMATS[name])
    widths = []
    for i, c in enumerate(columns):
        longest = max([len(str(c.get("titulo", "")))] + [len(str(r[i])) for r in rows[:300] if i < len(r) and not str(r[i]).startswith("=")])
        widths.append(c.get("ancho") or min(60, max(10, longest + 4)))
    out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
           '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>']
    out += [f'<col min="{i}" max="{i}" width="{w}" customWidth="1"/>' for i, w in enumerate(widths, 1)]
    out.append("</cols><sheetData>")
    header = "".join(cell(f"{letters(i)}1", c.get("titulo", ""), 14) for i, c in enumerate(columns, 1))
    out.append(f'<row r="1">{header}</row>')
    for r, row in enumerate(rows, 2):
        out.append(f'<row r="{r}">' + "".join(cell(f"{letters(i)}{r}", v, styles[i - 1]) for i, v in enumerate(row, 1)) + "</row>")
    if total:
        r = len(rows) + 2
        out.append(f'<row r="{r}">' + "".join(cell(f"{letters(i)}{r}", v, 7 + styles[i - 1]) for i, v in enumerate(total[:count], 1)) + "</row>")
    out.append("</sheetData>")
    if rows:
        out.append(f'<autoFilter ref="A1:{letters(count)}{len(rows) + 1}"/>')
    out.append("</worksheet>")
    return "".join(out)


def styles_xml():
    formats = "".join(f'<numFmt numFmtId="{164 + i}" formatCode={quoteattr(c)}/>' for i, c in enumerate(CODES) if i)
    ids = [0] + [164 + i for i in range(1, len(CODES))]
    normal = "".join(f'<xf numFmtId="{n}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' for n in ids)
    bold = "".join(f'<xf numFmtId="{n}" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' for n in ids)
    head = '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
    font = '<sz val="11"/>{}<name val="Calibri"/>'
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f'<numFmts count="{len(CODES) - 1}">{formats}</numFmts><fonts count="3"><font>{font.format("")}</font><font><b/>{font.format("")}</font>'
            f'<font><b/>{font.format(chr(60) + "color rgb=" + chr(34) + "FFFFFFFF" + chr(34) + "/>")}</font></fonts>'
            '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
            '<fill><patternFill patternType="solid"><fgColor rgb="FF33285A"/><bgColor indexed="64"/></patternFill></fill></fills>'
            '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"/><bottom/><diagonal/></border></borders>'
            '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            f'<cellXfs count="15">{normal}{bold}{head}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    with open(sys.argv[1], encoding="utf-8") as f:
        data = json.load(f)
    sheets = data.get("hojas") or [data]
    names = []
    for i, s in enumerate(sheets, 1):
        name = re.sub(r"[\[\]:*?/\\]", " ", str(s.get("nombre") or f"Hoja{i}"))[:31].strip("' ") or f"Hoja{i}"
        if name.lower() in [n.lower() for n in names]:
            name = f"{name[:27]} {i}"
        names.append(name)
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    pkg = "http://schemas.openxmlformats.org/package/2006"
    kind = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    n = len(sheets)
    with zipfile.ZipFile(sys.argv[2], "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", f'{head}<Types xmlns="{pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{kind}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="{kind}.styles+xml"/>' + "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="{kind}.worksheet+xml"/>' for i in range(1, n + 1)) + "</Types>")
        z.writestr("_rels/.rels", f'{head}<Relationships xmlns="{pkg}/relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr("xl/workbook.xml", f'{head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{rel}"><sheets>' + "".join(f'<sheet name={quoteattr(x)} sheetId="{i}" r:id="rId{i}"/>' for i, x in enumerate(names, 1)) + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", f'{head}<Relationships xmlns="{pkg}/relationships">' + "".join(f'<Relationship Id="rId{i}" Type="{rel}/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in range(1, n + 1)) + f'<Relationship Id="rId{n + 1}" Type="{rel}/styles" Target="styles.xml"/></Relationships>')
        z.writestr("xl/styles.xml", styles_xml())
        for i, s in enumerate(sheets, 1):
            z.writestr(f"xl/worksheets/sheet{i}.xml", sheet_xml(s))
    print(f"Creado {sys.argv[2]}: {n} hoja(s) ({', '.join(names)})")


main()
