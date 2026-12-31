---
name: git
description: "Usar git y GitHub: guardar cambios con buenos mensajes, ramas, conflictos, deshacer y pull requests."
---

# Git y GitHub

Antes de nada: `git status`, `git diff` y `git log --oneline -10`.

**Commits:** uno por idea. Mensaje con el estilo del repositorio, en imperativo y explicando el porqué. Revisa que no entren claves, `.env` ni archivos generados.

**Deshacer sin perder nada:**
- Cambios sin guardar: `git stash` antes que `git checkout .`.
- Commit ya subido: `git revert`.
- Commit perdido: `git reflog`.

**Conflictos:** lee ambos lados, entiende qué quería cada uno, combina y pasa las pruebas.

**Pull request:** `gh pr create` con qué cambia, por qué y cómo se ha probado.

Pide confirmación antes de `push`, `push --force`, `reset --hard`, `clean`, borrar ramas o reescribir historial compartido. Nunca fuerces sobre `main`.
