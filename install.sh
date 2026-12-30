#!/bin/sh

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

cleanup() {
  if [ -n "$terminal" ]; then stty "$terminal" </dev/tty || :; fi
  if [ -n "$stage" ]; then rm -rf "$stage"; fi
}

ask() {
  printf '%s' "$1" >/dev/tty
  IFS= read -r answer </dev/tty || fail 'Input cancelled.'
}

hidden() {
  terminal=$(stty -g </dev/tty)
  stty -echo </dev/tty
  ask "$1"
  stty "$terminal" </dev/tty
  terminal=''
  printf '\n' >/dev/tty
}

random_hex() {
  if command -v openssl >/dev/null; then
    openssl rand -hex 32
  else
    od -An -N32 -tx1 /dev/urandom | tr -d ' \n'
  fi
}

credentials() {
  email=${KEJAWAB_ADMIN_EMAIL:-}
  password=${KEJAWAB_ADMIN_PASSWORD:-}
  if [ -z "$email" ]; then
    "$interactive" || fail 'Set KEJAWAB_ADMIN_EMAIL for unattended installation.'
    ask 'Admin email: '
    email=$answer
  fi
  case $email in ?*@?*.?*) ;; *) fail 'Invalid admin email.' ;; esac
  if [ -z "$password" ] && "$interactive"; then
    while :; do
      hidden 'Password (8–128 characters, blank to generate): '
      password=$answer
      [ -n "$password" ] || break
      if [ "${#password}" -lt 8 ] || [ "${#password}" -gt 128 ]; then
        printf 'Use 8–128 characters.\n' >/dev/tty
        continue
      fi
      hidden 'Repeat password: '
      [ "$password" != "$answer" ] || break
      printf 'Passwords do not match. Try again.\n' >/dev/tty
    done
  fi
  if [ -z "$password" ]; then
    password=$(random_hex)
    [ "${#password}" = 64 ] || fail 'Cannot generate a password.'
    generated=true
  fi
  [ "${#password}" -ge 8 ] && [ "${#password}" -le 128 ] || fail 'Password must be 8–128 characters.'
}

settings() {
  port=${KEJAWAB_PORT:-}
  if [ -z "$port" ] && "$interactive"; then
    ask 'Local port [3000]: '
    port=$answer
  fi
  port=${port:-3000}
  check_port
  code=0
  curl -q -s --noproxy '*' --max-time 2 -o /dev/null "http://127.0.0.1:$port/" || code=$?
  [ "$code" = 7 ] || fail "Port $port appears busy. Choose another KEJAWAB_PORT."
  credentials
  provider=${LLM_BASE_URL:-}
  key=${LLM_API_KEY:-}
  model=${LLM_MODEL:-}
  if "$interactive" && [ "${LLM_BASE_URL+x}" != x ]; then
    ask 'Chat sends questions and article text to your provider.
OpenAI-compatible URL with tool calling, including /v1 (blank to skip): '
    provider=$answer
  fi
  if [ -n "$provider" ]; then
    if "$interactive" && [ "${LLM_API_KEY+x}" != x ]; then
      hidden 'API key: '
      key=$answer
    fi
    if "$interactive" && [ -z "$model" ]; then
      ask 'Model: '
      model=$answer
    fi
    [ -n "$model" ] || fail 'Set LLM_MODEL for chat.'
  fi
  search=${KEJAWAB_EMBEDDINGS:-on}
  case $search in on|off) ;; *) fail 'Set KEJAWAB_EMBEDDINGS to on or off.' ;; esac
  if [ "$search" = on ]; then
    printf "Semantic search is on. It downloads Google's Gemma embedding model (about 330 MB).\n"
    printf 'By continuing you accept https://ai.google.dev/gemma/terms. To skip it, set KEJAWAB_EMBEDDINGS=off.\n'
  fi
}

check_port() {
  case $port in ''|0*|*[!0-9]*) fail 'Invalid port.' ;; esac
  [ "$port" -le 65535 ] || fail 'Invalid port.'
}

setting() {
  case $2 in *"'"*|*[[:cntrl:]]*) fail "Invalid $1: remove single quotes and control characters." ;; esac
  printf "%s='%s'\n" "$1" "$2"
}

fresh() {
  if [ -e "$dir" ] || [ -L "$dir" ]; then
    [ -d "$dir" ] && [ ! -L "$dir" ] && [ -z "$(ls -A "$dir")" ] || fail "Not an empty folder or Kejawab install: $dir"
  fi
  settings
  repo=https://github.com/Ficky-Dev/kejawab
  archive=${KEJAWAB_ARCHIVE_URL:-$repo/archive/${KEJAWAB_REF:-main}.tar.gz}
  parent=$(dirname "$dir")
  mkdir -p "$parent"
  stage=$(mktemp -d "$parent/.kejawab.XXXXXXXX")
  curl -q -fsSL "$archive" -o "$stage/source.tar.gz"
  (umask 022; mkdir "$stage/app"; tar -xzf "$stage/source.tar.gz" --strip-components=1 -C "$stage/app")
  [ -f "$stage/app/docker-compose.yml" ] || fail 'Invalid Kejawab archive.'
  secret=$(random_hex)
  [ "${#secret}" = 64 ] || fail 'Cannot generate an authentication secret.'
  (
    umask 077
    setting BASE_URL "http://localhost:$port"
    setting PORT "$port"
    setting BETTER_AUTH_SECRET "$secret"
    setting LLM_BASE_URL "$provider"
    setting LLM_API_KEY "$key"
    setting LLM_MODEL "$model"
    setting SOURCE_URL "$repo"
    if [ "$search" = off ]; then setting EMBED_BASE_URL ''; fi
  ) >"$stage/config"
  chmod 600 "$stage/config"
  mv "$stage/config" "$stage/app/.env"
  if [ -d "$dir" ]; then rmdir "$dir"; fi
  mv "$stage/app" "$dir"
}

compose() (
  unset PORT BASE_URL BETTER_AUTH_SECRET SOURCE_URL CHAT_RETENTION_DAYS CHAT_HISTORY_TOKENS
  unset EMBED_BASE_URL EMBED_MODEL EMBED_API_KEY EMBED_QUERY_TEMPLATE EMBED_DOC_TEMPLATE
  unset LLM_BASE_URL LLM_API_KEY LLM_MODEL LLM_COMPACT_MODEL LLM_REASONING_EFFORT LLM_SUPPORT_CHECK
  unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES COMPOSE_DISABLE_ENV_FILE
  unset KEJAWAB_ADMIN_PASSWORD
  docker compose "$@"
)

setup() {
  compose exec -T knowledge node dist/src/cli.js setup "$@"
}

wait_for_search() {
  printf 'Waiting for the semantic search model...\n'
  remaining=150
  until [ "$(compose ps embeddings --format '{{.Health}}' </dev/null)" = healthy ]; do
    if [ "$remaining" -le 0 ]; then
      printf 'The model is not ready yet. Keyword search works meanwhile. Check: docker compose logs -f embeddings\n'
      return
    fi
    remaining=$((remaining - 1))
    sleep 2
  done
  printf 'Semantic search is ready.\n'
}

start() {
  cd "$dir"
  service=''
  if [ "$search" = off ]; then service=' knowledge'; fi
  logs="docker compose logs -f knowledge"
  # Split the optional service name only when present.
  # shellcheck disable=SC2086
  compose up -d --build $service </dev/null || fail "Start failed. In $dir run: $logs"
  url=http://localhost:$port
  remaining=60
  until curl -q -fs --noproxy '*' --max-time 2 "$url/healthz" -o /dev/null; do
    [ "$remaining" -gt 0 ] || fail "Health check failed. In $dir run: $logs"
    remaining=$((remaining - 1))
    sleep 1
  done
  state=$(setup </dev/null)
  case $state in
    '{"ready":true}') email='existing admin'; generated=false ;;
    '{"ready":false}')
      if [ "$resume" = true ]; then credentials; fi
      result=$(printf '%s' "$password" | setup "$email")
      [ "$result" = '{"ready":true,"created":true}' ] || fail 'Admin setup changed. Run the installer again.' ;;
    *) fail 'Unexpected setup response.' ;;
  esac
  if [ "$search" = on ]; then wait_for_search; fi
  printf 'Sign in: %s\nAdmin: %s\n' "$url" "$email"
  if "$generated"; then printf 'Save this password: %s\n' "$password"; fi
  printf 'Install folder: %s\nIn that folder:\n  Stop: docker compose stop\n  Start: docker compose start\n' "$dir"
  printf 'For chat, edit LLM_BASE_URL, LLM_API_KEY and LLM_MODEL in .env, then run: docker compose up -d%s\n' "$service"
  printf 'Listens on this machine only. For public access see README → Deploy.\n'
}

main() {
  set -eu
  stage='' terminal='' generated=false interactive=false resume=false
  trap cleanup EXIT
  trap 'exit 1' HUP INT TERM
  for tool in curl tar docker; do
    command -v "$tool" >/dev/null || fail "Install $tool first."
  done
  docker compose version </dev/null >/dev/null 2>&1 || fail 'Install Docker Compose v2.'
  docker info </dev/null >/dev/null 2>&1 || fail 'Start Docker and check your Docker permissions.'
  if (stty -g </dev/tty) >/dev/null 2>&1; then interactive=true; fi
  dir=${KEJAWAB_DIR:-$HOME/kejawab}
  case $dir in /*) ;; *) dir=$PWD/$dir ;; esac
  if [ -f "$dir/.env" ] && [ -f "$dir/docker-compose.yml" ]; then
    resume=true
    printf 'Resuming without upgrading. See README Deploy for upgrade steps.\n'
    port=$(sed -n "s/^[[:space:]]*PORT[[:space:]]*=[[:space:]]*['\"]*\([0-9]*\)['\"]*[[:space:]]*\(#.*\)\{0,1\}$/\1/p" "$dir/.env" | tail -1)
    port=${port:-3000}
    check_port
    search=on
    if grep -Eq "^[[:space:]]*EMBED_BASE_URL[[:space:]]*=[[:space:]]*(''|\"\")?[[:space:]]*(#.*)?$" "$dir/.env"; then search=off; fi
  else
    fresh
  fi
  start
}

main "$@"
