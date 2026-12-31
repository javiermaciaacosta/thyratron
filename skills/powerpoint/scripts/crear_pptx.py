#!/usr/bin/env python3
"""Crea un .pptx editable (16:9) desde JSON sin instalar nada. Uso: python3 crear_pptx.py datos.json salida.pptx"""
import json
import os
import re
import struct
import sys
import zipfile
from xml.sax.saxutils import escape

NS = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"')
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG = "http://schemas.openxmlformats.org/package/2006"
KIND = "application/vnd.openxmlformats-officedocument.presentationml"
HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
W, H = 12192000, 6858000
EMPTY = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'


def clean(text):
    return escape(re.sub("[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(text)))


def color(value, fallback):
    value = str(value or fallback).lstrip("#").upper()
    if not re.fullmatch("[0-9A-F]{6}", value):
        sys.exit(f"Color inválido: {value}. Usa #RRGGBB.")
    return value


def run(text, size, tone, bold=False):
    return f'<a:r><a:rPr lang="es-ES" sz="{size * 100}" b="{int(bold)}"><a:solidFill><a:schemeClr val="{tone}"/></a:solidFill></a:rPr><a:t>{clean(text)}</a:t></a:r>'


def para(text, size, tone="tx1", bold=False, bullet=False):
    if bullet:
        props = '<a:pPr marL="342900" indent="-342900"><a:spcBef><a:spcPts val="900"/></a:spcBef><a:buClr><a:schemeClr val="accent1"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>'
    else:
        props = "<a:pPr><a:buNone/></a:pPr>"
    return f"<a:p>{props}{run(text, size, tone, bold)}</a:p>"


def shape(n, name, box, paragraphs, anchor="t", holder=""):
    x, y, w, h = box
    kind = f'<p:ph type="{holder}"/>' if holder else ""
    lock = "<p:cNvSpPr/>" if holder else '<p:cNvSpPr txBox="1"/>'
    return (f'<p:sp><p:nvSpPr><p:cNvPr id="{n}" name="{name}"/>{lock}<p:nvPr>{kind}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>'
            f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="{anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>{"".join(paragraphs)}</p:txBody></p:sp>')


def bar(n, box):
    x, y, w, h = box
    return (f'<p:sp><p:nvSpPr><p:cNvPr id="{n}" name="Acento"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
            '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="es-ES"/></a:p></p:txBody></p:sp>')


def table(n, rows, box):
    x, y, w, h = box
    cols = max(len(r) for r in rows)
    size = 16 if len(rows) <= 8 else 12
    line = min(520000, h // len(rows))
    body = ""
    for i, row in enumerate(rows):
        cells = ""
        for c in list(row) + [""] * (cols - len(row)):
            tone = "bg1" if i == 0 else "tx1"
            fill = '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>' if i == 0 else "<a:noFill/>"
            edge = '<a:lnB w="9525"><a:solidFill><a:schemeClr val="tx1"><a:alpha val="25000"/></a:schemeClr></a:solidFill></a:lnB>'
            cells += f'<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>{run(c, size, tone, i == 0)}</a:p></a:txBody><a:tcPr anchor="ctr">{edge}{fill}</a:tcPr></a:tc>'
        body += f'<a:tr h="{line}">{cells}</a:tr>'
    grid = f'<a:gridCol w="{w // cols}"/>' * cols
    return (f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{n}" name="Tabla"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{line * len(rows)}"/></p:xfrm>'
            f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>{grid}</a:tblGrid>{body}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>')


def image_size(data):
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png", *struct.unpack(">II", data[16:24])
    if data[:2] == b"\xff\xd8":
        i = 2
        while i < len(data) - 9:
            marker, length = data[i + 1], struct.unpack(">H", data[i + 2:i + 4])[0]
            if marker in (0xC0, 0xC1, 0xC2):
                height, width = struct.unpack(">HH", data[i + 5:i + 9])
                return "jpeg", width, height
            i += 2 + length
    sys.exit("Las imágenes deben ser PNG o JPG.")


def picture(n, size, box):
    x, y, w, h = box
    scale = min(w / size[0], h / size[1])
    cx, cy = int(size[0] * scale), int(size[1] * scale)
    return (f'<p:pic><p:nvPicPr><p:cNvPr id="{n}" name="Imagen"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
            f'<p:spPr><a:xfrm><a:off x="{x + (w - cx) // 2}" y="{y + (h - cy) // 2}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>')


def slide_shapes(s, size):
    bullets, rows = s.get("puntos") or [], s.get("tabla")
    if not (bullets or rows or size):  # portada o separador
        out = [bar(2, (838200, 2350000, 900000, 70000)), shape(3, "Título", (838200, 2500000, 10515600, 1500000), [para(s.get("titulo", ""), 44, bold=True)], holder="ctrTitle")]
        if s.get("subtitulo"):
            out.append(shape(4, "Subtítulo", (838200, 4100000, 10515600, 1000000), [para(s["subtitulo"], 22)]))
        return out
    out = [shape(2, "Título", (838200, 420000, 10515600, 950000), [para(s.get("titulo", ""), 30, bold=True)], "ctr", "title"), bar(3, (930000, 1400000, 700000, 50000))]
    top, height = 1650000, 4600000
    if s.get("subtitulo"):
        out.append(shape(4, "Subtítulo", (838200, 1500000, 10515600, 500000), [para(s["subtitulo"], 18)]))
        top, height = 2050000, 4200000
    beside = bool(bullets) and bool(size or rows)
    if bullets:
        points = 22 if len(bullets) <= 5 else 18
        out.append(shape(5, "Contenido", (838200, top, 5000000 if beside else 10515600, height), [para(b, points, bullet=True) for b in bullets]))
    area = (6100000, top, 5253800, height) if beside else (838200, top, 10515600, height)
    if size:
        out.append(picture(6, size, area))
    elif rows:
        out.append(table(6, rows, area))
    return out


def rels(items):
    return f'{HEAD}<Relationships xmlns="{PKG}/relationships">' + "".join(f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{target}"/>' for i, t, target in items) + "</Relationships>"


def theme(colors):
    dark, light, accent = colors
    scheme = f'<a:dk1><a:srgbClr val="{dark}"/></a:dk1><a:lt1><a:srgbClr val="{light}"/></a:lt1><a:dk2><a:srgbClr val="{dark}"/></a:dk2><a:lt2><a:srgbClr val="{light}"/></a:lt2>'
    scheme += "".join(f'<a:accent{i}><a:srgbClr val="{accent}"/></a:accent{i}>' for i in range(1, 7)) + f'<a:hlink><a:srgbClr val="{accent}"/></a:hlink><a:folHlink><a:srgbClr val="{accent}"/></a:folHlink>'
    font = '<a:latin typeface="Helvetica Neue"/><a:ea typeface=""/><a:cs typeface=""/>'
    fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    effect = "<a:effectStyle><a:effectLst/></a:effectStyle>"
    return (f'{HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Tema"><a:themeElements><a:clrScheme name="Tema">{scheme}</a:clrScheme>'
            f'<a:fontScheme name="Tema"><a:majorFont>{font}</a:majorFont><a:minorFont>{font}</a:minorFont></a:fontScheme><a:fmtScheme name="Tema"><a:fillStyleLst>{fill * 3}</a:fillStyleLst>'
            f'<a:lnStyleLst>{("<a:ln>" + fill + "</a:ln>") * 3}</a:lnStyleLst><a:effectStyleLst>{effect * 3}</a:effectStyleLst><a:bgFillStyleLst>{fill * 3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>')


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    source = os.path.abspath(sys.argv[1])
    with open(source, encoding="utf-8") as f:
        data = json.load(f)
    slides = data.get("diapositivas") or []
    if not slides:
        sys.exit("Falta la lista 'diapositivas'.")
    colors = color(data.get("texto"), "1C1730"), color(data.get("fondo"), "FFFFFF"), color(data.get("acento"), "E07B1A")
    types = [("/ppt/presentation.xml", f"{KIND}.presentation.main+xml"), ("/ppt/slideMasters/slideMaster1.xml", f"{KIND}.slideMaster+xml"),
             ("/ppt/slideLayouts/slideLayout1.xml", f"{KIND}.slideLayout+xml"), ("/ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml")]
    has_notes = any(s.get("notas") for s in slides)
    with zipfile.ZipFile(sys.argv[2], "w", zipfile.ZIP_DEFLATED) as z:
        for i, s in enumerate(slides, 1):
            links, size = [("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml")], None
            if s.get("imagen"):
                with open(os.path.join(os.path.dirname(source), s["imagen"]), "rb") as f:
                    raw = f.read()
                ext, width, height = image_size(raw)
                size = (width, height)
                z.writestr(f"ppt/media/image{i}.{ext}", raw)
                links.append(("rId2", "image", f"../media/image{i}.{ext}"))
            if s.get("notas"):
                links.append(("rId3", "notesSlide", f"../notesSlides/notesSlide{i}.xml"))
                note = f'<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notas"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="es-ES"/><a:t>{clean(s["notas"])}</a:t></a:r></a:p></p:txBody></p:sp>'
                z.writestr(f"ppt/notesSlides/notesSlide{i}.xml", f"{HEAD}<p:notes {NS}><p:cSld><p:spTree>{EMPTY}{note}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>")
                z.writestr(f"ppt/notesSlides/_rels/notesSlide{i}.xml.rels", rels([("rId1", "notesMaster", "../notesMasters/notesMaster1.xml"), ("rId2", "slide", f"../slides/slide{i}.xml")]))
                types.append((f"/ppt/notesSlides/notesSlide{i}.xml", f"{KIND}.notesSlide+xml"))
            z.writestr(f"ppt/slides/slide{i}.xml", f'{HEAD}<p:sld {NS}><p:cSld><p:spTree>{EMPTY}{"".join(slide_shapes(s, size))}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>')
            z.writestr(f"ppt/slides/_rels/slide{i}.xml.rels", rels(links))
            types.append((f"/ppt/slides/slide{i}.xml", f"{KIND}.slide+xml"))
        background = '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
        clr = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
        z.writestr("ppt/slideMasters/slideMaster1.xml", f'{HEAD}<p:sldMaster {NS}><p:cSld>{background}<p:spTree>{EMPTY}</p:spTree></p:cSld>{clr}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>')
        z.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"), ("rId2", "theme", "../theme/theme1.xml")]))
        z.writestr("ppt/slideLayouts/slideLayout1.xml", f'{HEAD}<p:sldLayout {NS} type="blank"><p:cSld name="Libre"><p:spTree>{EMPTY}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>')
        z.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([("rId1", "slideMaster", "../slideMasters/slideMaster1.xml")]))
        z.writestr("ppt/theme/theme1.xml", theme(colors))
        n = len(slides)
        links = [("rId1", "slideMaster", "slideMasters/slideMaster1.xml")] + [(f"rId{i + 1}", "slide", f"slides/slide{i}.xml") for i in range(1, n + 1)]
        notes_list = ""
        if has_notes:
            links.append((f"rId{n + 2}", "notesMaster", "notesMasters/notesMaster1.xml"))
            notes_list = f'<p:notesMasterIdLst><p:notesMasterId r:id="rId{n + 2}"/></p:notesMasterIdLst>'
            z.writestr("ppt/notesMasters/notesMaster1.xml", f"{HEAD}<p:notesMaster {NS}><p:cSld>{background}<p:spTree>{EMPTY}</p:spTree></p:cSld>{clr}</p:notesMaster>")
            z.writestr("ppt/notesMasters/_rels/notesMaster1.xml.rels", rels([("rId1", "theme", "../theme/theme2.xml")]))
            z.writestr("ppt/theme/theme2.xml", theme(colors))
            types += [("/ppt/notesMasters/notesMaster1.xml", f"{KIND}.notesMaster+xml"), ("/ppt/theme/theme2.xml", types[3][1])]
        ids = "".join(f'<p:sldId id="{255 + i}" r:id="rId{i + 1}"/>' for i in range(1, n + 1))
        z.writestr("ppt/presentation.xml", f'{HEAD}<p:presentation {NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>{notes_list}<p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="{W}" cy="{H}"/><p:notesSz cx="{H}" cy="9144000"/></p:presentation>')
        z.writestr("ppt/_rels/presentation.xml.rels", rels(links))
        z.writestr("_rels/.rels", rels([("rId1", "officeDocument", "ppt/presentation.xml")]))
        z.writestr("[Content_Types].xml", f'{HEAD}<Types xmlns="{PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>' + "".join(f'<Override PartName="{p}" ContentType="{t}"/>' for p, t in types) + "</Types>")
    print(f"Creado {sys.argv[2]}: {len(slides)} diapositiva(s)")


main()
