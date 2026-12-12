# Project-scoped toolchain for Baton. Usage (from the repo root):
#   source scripts/env.sh
# Puts Homebrew's keg-only node@22 and the project-local Forge CLI first on PATH
# for THIS shell only. Global Node (node@20) is untouched.
_baton_root="$(cd "$(dirname "${BASH_SOURCE[0]:-${(%):-%x}}")/.." && pwd)"
export PATH="/opt/homebrew/opt/node@22/bin:${_baton_root}/node_modules/.bin:${PATH}"
unset _baton_root
