#!/usr/bin/env bash
# Sets up the tracker on Google Cloud: Cloud SQL, Secret Manager, the API as a
# public Cloud Run service, the collector as a Cloud Run job that Cloud
# Scheduler starts every 6 hours, the parsing pipeline (two Cloud Tasks queues,
# the worker as a private Cloud Run service, and a sweeper), and the dashboard
# as a second public Cloud Run service.
#
# Most steps create resources that cost money. Run them one at a time, in this
# order, from a clean checkout of the commit to deploy:
#
#   export PROJECT_ID=<the GCP project id>
#   infra/setup.sh apis        # turn on the Google Cloud APIs
#   infra/setup.sh registry    # the Artifact Registry repository for the image
#   infra/setup.sh database    # Cloud SQL instance, database, user, database-url secret
#   infra/setup.sh secrets     # admin key, and asks for each provider's API key
#   infra/setup.sh accounts    # one service account per workload, with its roles
#   infra/setup.sh image       # builds the two images of HEAD and pushes them
#   infra/setup.sh migrate     # applies the SQL migrations, as a Cloud Run job
#   infra/setup.sh seed        # loads seed/*.json, as a Cloud Run job
#   infra/setup.sh api         # deploys the public API
#   infra/setup.sh queue       # the Cloud Tasks queues: parse, and analyse for the model stage
#   infra/setup.sh worker      # deploys the private worker that parses answers
#   infra/setup.sh collector   # deploys the collector job (live: it spends money)
#   infra/setup.sh schedule    # starts the collector at $SCHEDULE
#   infra/setup.sh sweeper     # calls the worker's sweep every 10 minutes
#   infra/setup.sh web         # deploys the public dashboard
#   infra/setup.sh backfill    # parses stored answers again, after a parser change
#   infra/setup.sh analyse     # sends stored answers to the model stage
#
# The model stage (a language model reads each parsed answer) is off until
# ANALYSIS_PROVIDER and ANALYSIS_MODEL are set. To turn it on:
#
#   export ANALYSIS_PROVIDER=gemini ANALYSIS_MODEL=<model id>
#   infra/setup.sh secrets accounts queue worker analyse
#
# A paid model spends money: set ANALYSIS_DAILY_BUDGET_USD with it.
#
# Every step can run again: it creates what is missing and updates the rest.
# To deploy a new commit, after committing it:
#
#   infra/setup.sh image migrate api worker collector web
#
# Several steps run in the order given and stop at the first that fails. A
# deploy step refuses to run until the image step has pushed this commit.
#
# Needs gcloud, logged in as a project owner, and Docker.
#
# References, checked on 3 December 2026:
#   https://docs.cloud.google.com/sql/docs/postgres/connect-run
#   https://docs.cloud.google.com/run/docs/execute/jobs-on-schedule
#   https://docs.cloud.google.com/run/docs/configuring/services/secrets
#   https://docs.cloud.google.com/run/docs/authenticating/public

set -euo pipefail
cd "$(dirname "$0")/.."

# Settings. Override any of them in the environment.
PROJECT_ID="${PROJECT_ID:?Set PROJECT_ID to the GCP project id}"
REGION="${REGION:-europe-west3}"
# The engines the collector job asks. Each needs its API key in Secret Manager.
ENGINES="${ENGINES:-openai,anthropic,google,perplexity}"
PROJECT_SLUG="${PROJECT_SLUG:-ai-search-visibility-tools}"
# Answers per prompt and engine in each run. The cost of a run grows in step.
SAMPLES="${SAMPLES:-1}"
# Every 6 hours, on the hour, in UTC. DAILY_BUDGET_USD caps the day's runs
# together, not each run.
SCHEDULE="${SCHEDULE:-0 */6 * * *}"

# gcloud reads the project from this variable, so no command needs --project.
export CLOUDSDK_CORE_PROJECT="$PROJECT_ID"

# The model stage. Leave ANALYSIS_PROVIDER unset to keep what the worker has;
# `off` turns the stage off. `gemini` uses the Gemini key; `openrouter` has
# its own. The queue sends ANALYSE_PER_SECOND tasks a second at most: 0.2 is
# 12 a minute, under the 20 a minute OpenRouter gives a free model. Raise it
# for a paid model.
ANALYSIS_PROVIDER="${ANALYSIS_PROVIDER:-}"
ANALYSIS_MODEL="${ANALYSIS_MODEL:-}"
ANALYSIS_DAILY_BUDGET_USD="${ANALYSIS_DAILY_BUDGET_USD:-}"
ANALYSE_PER_SECOND="${ANALYSE_PER_SECOND:-0.2}"
ANALYSE_QUEUE=analyse
# 30 deliveries, waiting 30 seconds to an hour between them: about 23 hours,
# so a task outlasts a free model's daily limit.
ANALYSE_MAX_ATTEMPTS=30

# The parse queue's limits. The worker gets PARSE_MAX_ATTEMPTS, so it knows a
# task's last delivery.
PARSE_QUEUE=parse
PARSE_MAX_ATTEMPTS=5

INSTANCE=tracker-db
CONNECTION_NAME="$PROJECT_ID:$REGION:$INSTANCE"
REPOSITORY="$REGION-docker.pkg.dev/$PROJECT_ID/tracker"
IMAGE_TAG="${IMAGE_TAG:-$(git rev-parse --short HEAD)}"
IMAGE="$REPOSITORY/app:$IMAGE_TAG"
# The dashboard has its own image, because it is built with `next build`.
WEB_IMAGE="$REPOSITORY/web:$IMAGE_TAG"

die() {
  echo "setup.sh: $*" >&2
  exit 1
}

# The service account of one workload: api, collector, migrate, scheduler,
# worker, tasks, or web. `tasks` is who Cloud Tasks and the sweeper sign in as when
# they call the worker.
account() {
  echo "tracker-$1@$PROJECT_ID.iam.gserviceaccount.com"
}

# The environment variable that holds an engine's API key, as in .env.example.
key_variable() {
  case "$1" in
    openai) echo OPENAI_API_KEY ;;
    anthropic) echo ANTHROPIC_API_KEY ;;
    google) echo GEMINI_API_KEY ;;
    perplexity) echo PERPLEXITY_API_KEY ;;
    *) die "unknown engine: $1" ;;
  esac
}

# True when this run sets the model stage up with a provider.
analysis_on() {
  [[ -n "$ANALYSIS_PROVIDER" && "$ANALYSIS_PROVIDER" != off ]]
}

# The environment variable that holds the model stage's API key.
analysis_key_variable() {
  case "$ANALYSIS_PROVIDER" in
    gemini) echo GEMINI_API_KEY ;;
    openrouter) echo OPENROUTER_API_KEY ;;
    *) die "ANALYSIS_PROVIDER must be gemini, openrouter, or off" ;;
  esac
}

# Checked once, here: a wrong value must not get as far as a gcloud command.
case "$ANALYSIS_PROVIDER" in
  '' | off | gemini | openrouter) ;;
  *) die "ANALYSIS_PROVIDER must be gemini, openrouter, or off" ;;
esac

# Each secret is named after its variable: OPENAI_API_KEY is openai-api-key.
secret_name() {
  echo "$1" | tr 'A-Z_' 'a-z-'
}

engine_list() {
  echo "$ENGINES" | tr ',' ' '
}

ensure_secret() {
  gcloud secrets describe "$1" >/dev/null 2>&1 ||
    gcloud secrets create "$1" --replication-policy=automatic
}

has_value() {
  [[ -n "$(gcloud secrets versions list "$1" --filter=state:enabled \
    --limit=1 --format='value(name)')" ]]
}

# Stores a value as the secret's newest version. The value goes through stdin,
# so it is not in the command line or the shell history.
store_secret() {
  printf '%s' "$2" | gcloud secrets versions add "$1" --data-file=-
}

# Grants a service account read access to one secret, and no other.
grant_secret() {
  gcloud secrets add-iam-policy-binding "$1" \
    --member="serviceAccount:$2" \
    --role=roles/secretmanager.secretAccessor >/dev/null
}

# The worker's URL, or nothing when it is not deployed yet.
worker_url() {
  gcloud run services describe tracker-worker --region="$REGION" \
    --format='value(status.url)' 2>/dev/null || true
}

# The settings a process needs to enqueue through Cloud Tasks.
queue_env() {
  echo "TASKS_LOCATION=$REGION,TASKS_PROJECT=$PROJECT_ID,TASKS_INVOKER=$(account tasks),WORKER_URL=$1"
}

step_apis() {
  gcloud services enable \
    run.googleapis.com \
    sqladmin.googleapis.com \
    secretmanager.googleapis.com \
    cloudscheduler.googleapis.com \
    cloudtasks.googleapis.com \
    artifactregistry.googleapis.com \
    iam.googleapis.com
}

step_registry() {
  gcloud artifacts repositories describe tracker --location="$REGION" \
    >/dev/null 2>&1 ||
    gcloud artifacts repositories create tracker \
      --repository-format=docker \
      --location="$REGION"
}

step_database() {
  # The smallest instance: a shared-core tier, which only the Enterprise
  # edition offers. It allows about 25 connections. Each process opens up to
  # 10, so the API is capped at one instance (see step_api).
  # A public IP with no authorized networks: only the Cloud Run connector and
  # the Cloud SQL Auth Proxy, both checked by IAM, can reach it.
  # The postgres user gets a random password that is not kept; the app has
  # its own user. Reset it with `gcloud sql users set-password` if needed.
  gcloud sql instances describe "$INSTANCE" >/dev/null 2>&1 ||
    gcloud sql instances create "$INSTANCE" \
      --database-version=POSTGRES_18 \
      --edition=enterprise \
      --tier=db-f1-micro \
      --region="$REGION" \
      --storage-type=SSD \
      --storage-size=10 \
      --availability-type=zonal \
      --assign-ip \
      --backup-start-time=02:00 \
      --deletion-protection \
      --root-password="$(openssl rand -hex 24)"

  gcloud sql databases describe tracker --instance="$INSTANCE" \
    >/dev/null 2>&1 ||
    gcloud sql databases create tracker --instance="$INSTANCE"

  # The app's password exists only here and in the database-url secret. It is
  # hex, so it needs no escaping in a URL.
  ensure_secret database-url
  if ! gcloud sql users list --instance="$INSTANCE" --format='value(name)' |
    grep -qx tracker; then
    local password
    password="$(openssl rand -hex 24)"
    gcloud sql users create tracker --instance="$INSTANCE" \
      --password="$password"
    # Cloud Run mounts the instance's Unix socket under /cloudsql/, and pg
    # reads the socket path from `host=`. The `localhost` before it is
    # ignored by pg; it is there because `new URL()` rejects an empty host.
    store_secret database-url \
      "postgres://tracker:$password@localhost/tracker?host=/cloudsql/$CONNECTION_NAME"
  fi
}

step_secrets() {
  ensure_secret admin-key
  has_value admin-key || store_secret admin-key "$(openssl rand -hex 32)"
  echo "Read the admin key with: gcloud secrets versions access latest --secret=admin-key"

  local engine name value
  for engine in $(engine_list); do
    name="$(secret_name "$(key_variable "$engine")")"
    ensure_secret "$name"
    has_value "$name" && continue
    # Typed into this terminal, never into a chat, and not echoed.
    read -rsp "Paste the $engine API key for $name, or press Enter to skip: " value
    echo
    if [[ -n "$value" ]]; then
      store_secret "$name" "$value"
    else
      echo "Skipped $name. Leave $engine out of ENGINES until it has a value."
    fi
  done

  # The model stage's key, when it is not one of the engines' keys.
  if analysis_on; then
    name="$(secret_name "$(analysis_key_variable)")"
    ensure_secret "$name"
    if ! has_value "$name"; then
      read -rsp "Paste the $ANALYSIS_PROVIDER API key for $name, or press Enter to skip: " value
      echo
      [[ -z "$value" ]] || store_secret "$name" "$value"
    fi
  fi
}

step_accounts() {
  local workload
  # The web account gets no role at all: the dashboard only calls the public API.
  for workload in api collector migrate scheduler worker tasks web; do
    gcloud iam service-accounts describe "$(account "$workload")" \
      >/dev/null 2>&1 ||
      gcloud iam service-accounts create "tracker-$workload" \
        --display-name="AI answer tracker: $workload"
  done

  # Connecting to Cloud SQL. The role is granted on the project; this
  # project has only the one instance.
  for workload in api collector migrate worker; do
    gcloud projects add-iam-policy-binding "$PROJECT_ID" \
      --member="serviceAccount:$(account "$workload")" \
      --role=roles/cloudsql.client \
      --condition=None >/dev/null
    grant_secret database-url "$(account "$workload")"
  done

  grant_secret admin-key "$(account api)"
  local engine
  for engine in $(engine_list); do
    grant_secret "$(secret_name "$(key_variable "$engine")")" \
      "$(account collector)"
  done
  # The worker calls the model stage's provider, and gets that one key.
  if analysis_on; then
    grant_secret "$(secret_name "$(analysis_key_variable)")" "$(account worker)"
  fi
  # The collector and the worker create tasks that sign in as the tasks
  # account, which needs this role on that account.
  for workload in collector worker; do
    gcloud iam service-accounts add-iam-policy-binding "$(account tasks)" \
      --member="serviceAccount:$(account "$workload")" \
      --role=roles/iam.serviceAccountUser >/dev/null
  done
  # The scheduler account gets one role, on the collector job itself, in
  # step_schedule, because the job must exist first. The same goes for the
  # tasks account and the worker, in step_worker.
}

step_image() {
  # The image is tagged with the commit, so it must hold exactly that commit.
  [[ -z "$(git status --porcelain)" ]] ||
    die "the working tree has changes; commit them first, then run the image step again"
  gcloud auth configure-docker "$REGION-docker.pkg.dev" --quiet
  # Cloud Run runs linux/amd64 images.
  docker build --platform linux/amd64 -t "$IMAGE" .
  docker push "$IMAGE"
  docker build --platform linux/amd64 -f apps/web/Dockerfile -t "$WEB_IMAGE" .
  docker push "$WEB_IMAGE"
  echo "Pushed $IMAGE and $WEB_IMAGE"
}

# Stops unless this commit's image is in the registry. Cloud Run accepts a
# deploy of a tag that does not exist and only then fails with "Image not
# found", which leaves a broken revision behind.
require_image() {
  gcloud artifacts docker images describe "$1" >/dev/null 2>&1 ||
    die "the image $1 is not in the registry. Commit, then run: infra/setup.sh image"
}

# Deploys a one-off Cloud Run job that runs a CLI against Cloud SQL as the
# migrate account, then runs it and waits.
run_once() {
  require_image "$IMAGE"
  gcloud run jobs deploy "tracker-$1" \
    --image="$IMAGE" \
    --region="$REGION" \
    --service-account="$(account migrate)" \
    --set-cloudsql-instances="$CONNECTION_NAME" \
    --set-secrets=DATABASE_URL=database-url:latest \
    --command=node \
    --args="$2" \
    --max-retries=0 \
    --task-timeout=10m
  gcloud run jobs execute "tracker-$1" --region="$REGION" --wait
}

step_migrate() {
  run_once migrate packages/db/src/cli/migrate.ts
}

step_seed() {
  # Seeding again resets the seeded brands' aliases and domains to the file's
  # values, undoing edits made through the API. Prompts are only added.
  # With SEED_PRUNE=1 it also deletes the brands the file no longer lists,
  # with their mentions; run the backfill step afterwards.
  run_once seed "packages/core/src/cli/seed.ts${SEED_PRUNE:+,--prune}"
}

# Runs one of the two backfill commands as a Cloud Run job, under the
# collector's account, which may read the database and add tasks. It gets no
# provider key: the worker does the work.
backfill_job() {
  local job="$1" script="$2"
  require_image "$IMAGE"
  local worker
  worker="$(worker_url)"
  [[ -n "$worker" ]] || die "deploy the worker first"

  gcloud run jobs deploy "$job" \
    --image="$IMAGE" \
    --region="$REGION" \
    --service-account="$(account collector)" \
    --set-cloudsql-instances="$CONNECTION_NAME" \
    --set-secrets=DATABASE_URL=database-url:latest \
    --set-env-vars="$(queue_env "$worker")" \
    --command=node \
    --args="$script" \
    --max-retries=0 \
    --task-timeout=10m
  gcloud run jobs execute "$job" --region="$REGION" --wait
}

step_backfill() {
  # Sends every answer the current parser version has not parsed through the
  # queue again. Run it after deploying a worker with a higher PARSER_VERSION.
  backfill_job tracker-backfill packages/core/src/cli/parse-backfill.ts
}

step_analyse() {
  # Sends every parsed answer the model stage has not read with the current
  # ANALYSIS_VERSION through its queue: after turning the stage on, after
  # raising ANALYSIS_VERSION, and after a parse backfill has finished. The
  # queue is slow, so the readings arrive over minutes or hours.
  backfill_job tracker-analyse-backfill packages/core/src/cli/analyse-backfill.ts
}

step_api() {
  require_image "$IMAGE"
  # Public: the invoker IAM check is off, which Google recommends over
  # granting the invoker role to allUsers. Write routes check x-admin-key.
  # One instance at most, for the database's connection limit.
  gcloud run deploy tracker-api \
    --image="$IMAGE" \
    --region="$REGION" \
    --service-account="$(account api)" \
    --add-cloudsql-instances="$CONNECTION_NAME" \
    --set-secrets=DATABASE_URL=database-url:latest,ADMIN_KEY=admin-key:latest \
    --no-invoker-iam-check \
    --min-instances=0 \
    --max-instances=1 \
    --cpu=1 \
    --memory=512Mi
}

step_queue() {
  # 5 deliveries per task, waiting 10 seconds to 5 minutes between them, and
  # at most 5 tasks at the worker at once.
  local verb=create
  gcloud tasks queues describe "$PARSE_QUEUE" --location="$REGION" \
    >/dev/null 2>&1 && verb=update
  gcloud tasks queues "$verb" "$PARSE_QUEUE" \
    --location="$REGION" \
    --max-attempts="$PARSE_MAX_ATTEMPTS" \
    --min-backoff=10s \
    --max-backoff=300s \
    --max-concurrent-dispatches=5

  # The model stage's queue is slow on purpose: a provider's rate limit, not
  # the worker, decides how fast answers can be read. A failed task waits
  # longer each time, up to an hour, so a daily limit is waited out.
  verb=create
  gcloud tasks queues describe "$ANALYSE_QUEUE" --location="$REGION" \
    >/dev/null 2>&1 && verb=update
  gcloud tasks queues "$verb" "$ANALYSE_QUEUE" \
    --location="$REGION" \
    --max-attempts="$ANALYSE_MAX_ATTEMPTS" \
    --min-backoff=30s \
    --max-backoff=3600s \
    --max-doublings=7 \
    --max-dispatches-per-second="$ANALYSE_PER_SECOND" \
    --max-concurrent-dispatches=2

  # Only the collector (and the backfill jobs, which run as it) and the
  # worker may add tasks.
  local workload queue
  for queue in "$PARSE_QUEUE" "$ANALYSE_QUEUE"; do
    for workload in collector worker; do
      gcloud tasks queues add-iam-policy-binding "$queue" \
        --location="$REGION" \
        --member="serviceAccount:$(account "$workload")" \
        --role=roles/cloudtasks.enqueuer >/dev/null
    done
  done
}

step_worker() {
  require_image "$IMAGE"
  # Private: a request needs an identity token of an account with the invoker
  # role, and only the tasks account has it. One instance and 8 requests at
  # once: the two queues' limits together (5 and 2) and the sweeper, which
  # also keeps the worker to a few database connections.
  # --update-secrets, not --set-secrets: the model stage's key, set below on
  # an earlier run, stays.
  gcloud run deploy tracker-worker \
    --image="$IMAGE" \
    --region="$REGION" \
    --service-account="$(account worker)" \
    --add-cloudsql-instances="$CONNECTION_NAME" \
    --update-secrets=DATABASE_URL=database-url:latest \
    --command=node \
    --args=apps/worker/src/main.ts \
    --no-allow-unauthenticated \
    --min-instances=0 \
    --max-instances=1 \
    --concurrency=8 \
    --cpu=1 \
    --memory=512Mi

  gcloud run services add-iam-policy-binding tracker-worker \
    --region="$REGION" \
    --member="serviceAccount:$(account tasks)" \
    --role=roles/run.invoker >/dev/null

  # The sweeper enqueues tasks that come back to this service, so it needs
  # its own URL, which exists only after the first deploy.
  gcloud run services update tracker-worker \
    --region="$REGION" \
    --update-env-vars="PARSE_MAX_ATTEMPTS=$PARSE_MAX_ATTEMPTS,ANALYSE_MAX_ATTEMPTS=$ANALYSE_MAX_ATTEMPTS,$(queue_env "$(worker_url)")"

  # The model stage. With ANALYSIS_PROVIDER unset, the worker keeps the
  # settings it has.
  if [[ "$ANALYSIS_PROVIDER" == off ]]; then
    gcloud run services update tracker-worker \
      --region="$REGION" \
      --remove-env-vars=ANALYSIS_PROVIDER,ANALYSIS_MODEL,ANALYSIS_DAILY_BUDGET_USD
  elif analysis_on; then
    [[ -n "$ANALYSIS_MODEL" ]] || die "set ANALYSIS_MODEL with ANALYSIS_PROVIDER"
    local variable
    variable="$(analysis_key_variable)"
    gcloud run services update tracker-worker \
      --region="$REGION" \
      --update-env-vars="ANALYSIS_PROVIDER=$ANALYSIS_PROVIDER,ANALYSIS_MODEL=$ANALYSIS_MODEL,ANALYSIS_DAILY_BUDGET_USD=$ANALYSIS_DAILY_BUDGET_USD" \
      --update-secrets="$variable=$(secret_name "$variable"):latest"
  fi
}

step_collector() {
  require_image "$IMAGE"
  local budget="${DAILY_BUDGET_USD:?Set DAILY_BUDGET_USD, the daily cap in US dollars}"
  local secrets=DATABASE_URL=database-url:latest
  local engine variable name
  for engine in $(engine_list); do
    variable="$(key_variable "$engine")"
    name="$(secret_name "$variable")"
    has_value "$name" || die "$name has no value; run the secrets and accounts steps"
    secrets="$secrets,$variable=$name:latest"
  done

  # With the worker deployed, each saved answer becomes a parse task. Without
  # it, answers wait unparsed.
  local env_vars="ENGINE_MODE=live,DAILY_BUDGET_USD=$budget"
  local worker
  worker="$(worker_url)"
  if [[ -n "$worker" ]]; then
    env_vars="$env_vars,$(queue_env "$worker")"
  else
    echo "The worker is not deployed: answers will not be parsed."
  fi

  # `^|^` makes `|` the separator of --args, because --engines holds commas.
  # A failed task is started once more; the collector carries on where it
  # stopped and checks the budget before every call.
  gcloud run jobs deploy tracker-collect \
    --image="$IMAGE" \
    --region="$REGION" \
    --service-account="$(account collector)" \
    --set-cloudsql-instances="$CONNECTION_NAME" \
    --set-secrets="$secrets" \
    --set-env-vars="$env_vars" \
    --command=node \
    --args="^|^packages/core/src/cli/collect.ts|--project|$PROJECT_SLUG|--trigger|schedule|--engines|$ENGINES|--samples|$SAMPLES" \
    --tasks=1 \
    --max-retries=1 \
    --task-timeout=1h \
    --cpu=1 \
    --memory=512Mi
  echo "Run it once by hand with: gcloud run jobs execute tracker-collect --region=$REGION --wait"
}

step_schedule() {
  # The scheduler account may run this one job, and do nothing else.
  gcloud run jobs add-iam-policy-binding tracker-collect \
    --region="$REGION" \
    --member="serviceAccount:$(account scheduler)" \
    --role=roles/run.invoker >/dev/null

  local verb=create
  gcloud scheduler jobs describe tracker-collect-daily --location="$REGION" \
    >/dev/null 2>&1 && verb=update
  gcloud scheduler jobs "$verb" http tracker-collect-daily \
    --location="$REGION" \
    --schedule="$SCHEDULE" \
    --time-zone=Etc/UTC \
    --uri="https://run.googleapis.com/v2/projects/$PROJECT_ID/locations/$REGION/jobs/tracker-collect:run" \
    --http-method=POST \
    --oauth-service-account-email="$(account scheduler)"
  echo "Pause it with: gcloud scheduler jobs pause tracker-collect-daily --location=$REGION"
}

step_sweeper() {
  # Every 10 minutes the worker enqueues answers whose parse task was never
  # created. The call signs in as the tasks account, like a task.
  local worker
  worker="$(worker_url)"
  [[ -n "$worker" ]] || die "deploy the worker first"

  local verb=create
  gcloud scheduler jobs describe tracker-sweep --location="$REGION" \
    >/dev/null 2>&1 && verb=update
  gcloud scheduler jobs "$verb" http tracker-sweep \
    --location="$REGION" \
    --schedule="*/10 * * * *" \
    --time-zone=Etc/UTC \
    --uri="$worker/tasks/sweep" \
    --http-method=POST \
    --oidc-service-account-email="$(account tasks)" \
    --oidc-token-audience="$worker"
}

step_web() {
  require_image "$WEB_IMAGE"
  # Public, like the API. It holds no secret and has no database access: it
  # reads everything from the API's public routes.
  local api
  api="$(gcloud run services describe tracker-api --region="$REGION" \
    --format='value(status.url)' 2>/dev/null || true)"
  [[ -n "$api" ]] || die "deploy the api first"

  gcloud run deploy tracker-web \
    --image="$WEB_IMAGE" \
    --region="$REGION" \
    --service-account="$(account web)" \
    --set-env-vars="API_URL=$api,PROJECT_SLUG=$PROJECT_SLUG" \
    --no-invoker-iam-check \
    --min-instances=0 \
    --max-instances=2 \
    --cpu=1 \
    --memory=512Mi
}

# To query Cloud SQL from this machine, use the Cloud SQL Auth Proxy
# (https://docs.cloud.google.com/sql/docs/postgres/sql-proxy). It signs in
# with `gcloud auth application-default login`:
#
#   cloud-sql-proxy --port 5433 "$PROJECT_ID:$REGION:tracker-db"
#   psql "host=127.0.0.1 port=5433 dbname=tracker user=tracker"
#
# psql asks for the password, which is in the database-url secret.

STEPS="apis registry database secrets accounts image migrate seed api queue worker collector schedule sweeper web backfill analyse"

[[ $# -gt 0 ]] || die "give one or more steps, in order: $STEPS"
# Check every name before running anything.
for step in "$@"; do
  [[ " $STEPS " == *" $step "* ]] || die "unknown step '$step'. Steps: $STEPS"
done
# Several steps run in the order given and stop at the first that fails.
for step in "$@"; do
  echo "== $step"
  "step_$step"
done
