---
name: imagen-video-audio
description: "Convertir, recortar, comprimir y editar imágenes, vídeo y audio con las herramientas del Mac y ffmpeg."
---

# Imagen, vídeo y audio

Trabaja siempre sobre una copia y crea un archivo nuevo.

**Imágenes con `sips`** (incluido en macOS):
- Tamaño: `sips -Z 1600 foto.jpg --out foto-1600.jpg`
- Formato: `sips -s format jpeg -s formatOptions 80 foto.heic --out foto.jpg`
- Recorte centrado: `sips -c ALTO ANCHO foto.jpg --out recorte.jpg`

**Vídeo y audio con `ffmpeg`.** Comprueba `which ffmpeg`. Si falta, propón `brew install ffmpeg` y espera confirmación.
- Comprimir: `ffmpeg -i in.mov -c:v libx264 -crf 23 -preset medium -c:a aac out.mp4`
- Cortar: `ffmpeg -ss 00:00:10 -to 00:00:25 -i in.mp4 -c:v libx264 -c:a aac corte.mp4`
- Sacar audio: `ffmpeg -i in.mp4 -vn -b:a 192k out.mp3`
- GIF: `ffmpeg -i in.mp4 -vf "fps=12,scale=640:-1" out.gif`

Sin ffmpeg, `afconvert` convierte audio y `avconvert` vídeo. Usa `IsDaemon: true` en trabajos largos y sigue el avance con `manage_task`. Al final compara tamaño y duración, y revisa la imagen o un fotograma con `read_file`.

**Crear imágenes:** `generate_image`. Con Html para carteles, iconos y diagramas; sin Html para fotos, si hay API key.
