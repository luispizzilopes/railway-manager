// Tipos dos DTOs da API do Railway Manager (espelham o JSON do backend).

export type Uuid = string
export type Iso = string

export type ObservedState =
  | 'running'
  | 'stopped'
  | 'sleeping'
  | 'transitioning'
  | 'failed'
  | 'awaiting_approval'
  | 'unknown'

export type Freshness = 'fresh' | 'stale' | 'unavailable'
export type SyncStatus = 'never' | 'ok' | 'failed' | 'not_found'
export type PowerKind = 'start' | 'stop'
export type OperationScope = 'instance' | 'project' | 'batch'
export type OperationStatus = 'pending' | 'running' | 'succeeded' | 'partially_failed' | 'failed'
export type ItemResult =
  | 'pending'
  | 'running'
  | 'verifying'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'timed_out'
  | 'interrupted'

export type DeploymentStatus =
  | 'BUILDING'
  | 'CRASHED'
  | 'DEPLOYING'
  | 'FAILED'
  | 'INITIALIZING'
  | 'NEEDS_APPROVAL'
  | 'QUEUED'
  | 'REMOVED'
  | 'REMOVING'
  | 'SKIPPED'
  | 'SLEEPING'
  | 'SUCCESS'
  | 'WAITING'

export interface ApiErrorBody {
  code: string
  message: string
  details?: Record<string, unknown>
}

export type CredentialKind = 'account' | 'workspace'
export type CredentialStatus = 'valid' | 'invalid' | 'undecipherable'

export interface Credential {
  id: Uuid
  kind: CredentialKind
  workspace_id: Uuid | null
  label: string
  masked_suffix: string
  status: CredentialStatus
  validated_at: Iso | null
  created_at: Iso
}

export interface Project {
  id: Uuid
  credential_id: Uuid | null
  railway_project_id: Uuid
  name: string
  display_name: string | null
  description: string | null
  created_at: Iso
  last_synced_at: Iso | null
  sync_status: SyncStatus
}

export interface Environment {
  id: Uuid
  project_id: Uuid
  railway_environment_id: Uuid
  name: string
  is_ephemeral: boolean
}

export interface Service {
  id: Uuid
  project_id: Uuid
  railway_service_id: Uuid
  name: string
}

export interface ServiceInstance {
  id: Uuid
  service_id: Uuid
  environment_id: Uuid
  observed_state: ObservedState
  not_found: boolean
  latest_deployment_id: Uuid | null
  latest_deployment_status: DeploymentStatus | null
  custom_domains: string[]
  last_observed_at: Iso | null
  last_sync_error: string | null
}

export interface InstanceView {
  instance: ServiceInstance
  project: Project
  service: Service
  environment: Environment
}

export interface RailwayProject {
  id: Uuid
  name: string
  description: string | null
  workspace_id: Uuid | null
}

export interface Workspace {
  id: Uuid
  name: string
}

export interface DiscoveredWorkspace {
  workspace: Workspace | null
  projects: { project: RailwayProject; managed: boolean }[]
}

export interface DiscoveredEnvironment {
  environment: { id: Uuid; name: string; is_ephemeral: boolean }
  instances: { service_id: Uuid; service_name: string; state: ObservedState; managed: boolean }[]
}

export interface ImportFailure {
  id: string
  reason: string
}

export interface ProjectImportReport {
  imported: Project[]
  already_managed: string[]
  failed: ImportFailure[]
}

export interface InstanceImportReport {
  imported: Uuid[]
  already_managed: string[]
  failed: ImportFailure[]
}

export interface RefreshReport {
  refreshed: number
  not_found: number
  failed: number
}

export interface InstanceCard {
  id: Uuid
  service_name: string
  state: ObservedState
  freshness: Freshness
  not_found: boolean
  last_observed_at: Iso | null
  last_sync_error: string | null
  latest_deployment_status: DeploymentStatus | null
  busy: boolean
}

export interface Operation {
  id: Uuid
  kind: PowerKind
  scope: OperationScope
  trigger: OperationTrigger
  schedule_name?: string | null
  scheduled_action_label?: string | null
  requested_by: string
  plan_id: Uuid
  status: OperationStatus
  created_at: Iso
  started_at: Iso | null
  finished_at: Iso | null
}

export interface InstanceLabel {
  project_id: Uuid
  project_name: string
  railway_project_id: Uuid
  service_name: string
  railway_service_id: Uuid
  environment_name: string
  railway_environment_id: Uuid
}

export interface OperationItem {
  id: Uuid
  operation_id: Uuid
  service_instance_id: Uuid | null
  label: InstanceLabel
  previous_state: ObservedState
  desired_state: ObservedState
  final_state: ObservedState | null
  deployment_id: Uuid | null
  result: ItemResult
  error_message: string | null
  started_at: Iso | null
  finished_at: Iso | null
  duration_ms: number | null
}

export interface OperationSummary {
  operation: Operation
  total: number
  succeeded: number
  failed: number
  skipped: number
  active: number
  projects: string[]
}

export type AlertCode =
  | 'no_credential'
  | 'credential_invalid'
  | 'credential_undecipherable'
  | 'rate_limited'
  | 'project_not_found'

export interface NextAction {
  action: PowerKind
  at: Iso
  schedule_id: Uuid
  schedule_name: string
}

export interface Dashboard {
  generated_at: Iso
  integration_ready: boolean
  credential: Credential | null
  indicators: {
    projects: number
    instances: number
    running: number
    sleeping: number
    stopped: number
    failed: number
    other: number
  }
  projects: {
    project: Project
    environments: { environment: Environment; instances: InstanceCard[] }[]
    custom_domains: string[]
    next_action: NextAction | null
  }[]
  recent_operations: OperationSummary[]
  alerts: { code: AlertCode; message: string }[]
  rate_limit: { paused_until: Iso | null; remaining: number | null; limit: number | null }
}

export type PowerTarget =
  | { type: 'instance'; instance_id: Uuid }
  | { type: 'project'; project_id: Uuid; environment_id?: Uuid | null; instance_ids?: Uuid[] | null }
  | { type: 'batch'; project_ids: Uuid[]; environment_name?: string | null }
  | { type: 'instances'; instance_ids: Uuid[] }

export interface PlanEntry {
  instance_id: Uuid
  project_id: Uuid
  project_name: string
  service_name: string
  environment_name: string
  current_state: ObservedState
  action: 'will_stop' | 'will_start' | 'will_skip'
  deployments: number
  reason_code: string | null
  reason: string | null
  fails: boolean
}

export interface Plan {
  plan_id: Uuid
  kind: PowerKind
  scope: OperationScope
  created_at: Iso
  expires_at: Iso
  entries: PlanEntry[]
  estimate: { mutations: number; reads_per_poll: number }
}

export interface OperationDetail {
  operation: Operation
  items: OperationItem[]
  done: boolean
}

export type OperationTrigger = 'manual' | 'schedule' | 'scheduled_action'

export interface HistoryEntry {
  item: OperationItem
  kind: PowerKind
  scope: OperationScope
  requested_by: string
  trigger: OperationTrigger
  schedule_name: string | null
  scheduled_action_label: string | null
  operation_status: OperationStatus
  created_at: Iso
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  per_page: number
}

export interface HistoryFilters {
  project?: string
  service?: string
  environment?: string
  kind?: string
  result?: string
  trigger?: string
  from?: string
  to?: string
  page?: number
}

export interface ScheduleWindow {
  start: string
  end: string
}

export type ScheduleTarget =
  | { type: 'project'; environment_id: Uuid | null }
  | { type: 'instances'; instance_ids: Uuid[] }

export interface Schedule {
  id: Uuid
  project_id: Uuid
  name: string
  enabled: boolean
  timezone: string
  /** 0 = segunda … 6 = domingo */
  days: number[]
  windows: ScheduleWindow[]
  target: ScheduleTarget
  paused_reason: string | null
  created_at: Iso
  updated_at: Iso
}

export interface Occurrence {
  at: Iso
  action: PowerKind
  window: number
}

export interface ScheduleView {
  schedule: Schedule
  next_runs: Occurrence[]
  warnings: string[]
}

export type RunStatus = 'pending' | 'executed' | 'late' | 'skipped' | 'missed' | 'failed'

export interface ScheduleRun {
  id: Uuid
  schedule_id: Uuid
  schedule_name: string
  action: PowerKind
  scheduled_for: Iso
  processed_at: Iso
  status: RunStatus
  operation_id: Uuid | null
  message: string | null
}

export interface ScheduleInput {
  project_id?: Uuid
  name: string
  timezone: string
  days: number[]
  windows: ScheduleWindow[]
  target: ScheduleTarget
}

export type ActionTarget =
  | { type: 'all'; environment_name?: string | null }
  | { type: 'projects'; project_ids: Uuid[]; environment_name?: string | null }
  | { type: 'instances'; instance_ids: Uuid[] }

export type ScheduledActionStatus =
  | 'pending'
  | 'processing'
  | 'executed'
  | 'late'
  | 'skipped'
  | 'missed'
  | 'failed'
  | 'cancelled'

export interface ScheduledAction {
  id: Uuid
  kind: PowerKind
  run_at: Iso
  target: ActionTarget
  note: string | null
  label: string
  status: ScheduledActionStatus
  message: string | null
  operation_id: Uuid | null
  created_at: Iso
  processed_at: Iso | null
}

export interface ScheduledActionInput {
  kind: PowerKind
  run_at: Iso
  target: ActionTarget
  note?: string | null
}

export type LogSeverity = 'error' | 'warn' | 'info' | 'debug'
export type LogKind = 'runtime' | 'build'

export interface LogLine {
  /** ISO 8601 em UTC. */
  timestamp: string
  severity: LogSeverity | null
  message: string
}

export interface LogsResponse {
  deployment_id: Uuid | null
  deployment_status: string | null
  /** O deploy lido é o mais recente da instância. */
  is_current: boolean
  truncated: boolean
  lines: LogLine[]
}

export interface DeploymentSummary {
  id: Uuid
  status: string
  created_at: string | null
  is_current: boolean
}

export interface LogsFilters {
  type?: LogKind
  deployment_id?: string
  start?: string
  end?: string
  severity?: LogSeverity[]
  q?: string
  limit?: number
}

export type Role = 'viewer' | 'operator' | 'admin' | 'master'
export type AssignableRole = Exclude<Role, 'master'>

export interface Session {
  authenticated: boolean
  username: string
  role: Role
}

export interface ManagedUser {
  id: Uuid
  username: string
  role: AssignableRole
  is_active: boolean
  created_at: string
  updated_at: string
}

// ---------- custos ----------

/** Valores em USD por recurso; `volume` soma disco e backup. */
export interface ResourceBreakdown {
  cpu: number
  memory: number
  network: number
  volume: number
}

export interface CostError {
  code: string
  message: string
}

export interface ServiceCost {
  /** `null` para uso que o Railway não atribui a um serviço. */
  railway_service_id: string | null
  service_id: Uuid | null
  name: string | null
  managed: boolean
  current: number
  by_resource: ResourceBreakdown
}

export interface ProjectCost {
  project_id: Uuid
  railway_project_id: string
  name: string
  status: 'ok' | 'unavailable'
  error: CostError | null
  current: number
  estimated: number
  by_resource: ResourceBreakdown
  services: ServiceCost[]
}

export interface CostReport {
  read_at: string
  /** Leitura anterior devolvida porque a atualização falhou. */
  stale: boolean
  /** Algum projeto não pôde ser lido; os totais cobrem só os demais. */
  incomplete: boolean
  error: CostError | null
  period: { start: string; end: string } | null
  currency: 'USD'
  totals: { current: number; estimated: number; by_resource: ResourceBreakdown }
  projects: ProjectCost[]
}

// ---------- Rotação de segredos ----------

export type DatabaseEngine = 'postgres' | 'mysql' | 'redis' | 'mongo'
export type SecretField = 'password' | 'access_key_id' | 'secret_access_key' | 'secret'
export type SecretCharset = 'alphanumeric' | 'hex'

export interface SecretGenerator {
  length: number
  charset: SecretCharset
}
export type BindingMode = 'value' | 'template' | 'replace'
export type RotationKind = 'rotate' | 'reapply'
export type RotationTrigger = 'manual' | 'schedule'
export type RotationStatus = 'pending' | 'running' | 'succeeded' | 'partially_failed' | 'failed' | 'skipped' | 'interrupted'
export type StepResult = 'pending' | 'succeeded' | 'failed' | 'skipped' | 'interrupted'
export type RedeployDecision = 'redeploy' | 'skip_not_running' | 'skip_unknown'

export type SourceTarget =
  | { kind: 'database'; railway_service_id: Uuid; engine: DatabaseEngine }
  | { kind: 'bucket'; railway_bucket_id: Uuid }
  | { kind: 'custom'; railway_service_id: Uuid; service_name: string; variable_name: string; generator: SecretGenerator }

export interface RotationSchedule {
  interval_days: number
  enabled: boolean
  next_rotation_at: Iso | null
}

export interface SecretSource {
  id: Uuid
  project_id: Uuid
  environment_id: Uuid
  display_name: string
  target: SourceTarget
  schedule: RotationSchedule | null
  created_at: Iso
  updated_at: Iso
}

export interface SecretRotation {
  id: Uuid
  source_id: Uuid | null
  source_name: string
  project_name: string
  environment_name: string
  target: SourceTarget
  kind: RotationKind
  trigger: RotationTrigger
  requested_by: string
  status: RotationStatus
  error_message: string | null
  created_at: Iso
  started_at: Iso | null
  finished_at: Iso | null
}

export interface SecretRotationItem {
  id: Uuid
  binding_id: Uuid | null
  service_instance_id: Uuid | null
  project_name: string
  service_name: string
  environment_name: string
  variable_name: string
  mode: BindingMode
  write_result: StepResult
  redeploy_result: StepResult
  error_message: string | null
}

export interface SourceSummary extends SecretSource {
  project_name: string
  environment_name: string
  railway_environment_id: Uuid
  binding_count: number
  last_rotation: SecretRotation | null
}

export interface BindingSpecInput {
  service_instance_id: Uuid
  variable_name: string
  mode: BindingMode
  field?: SecretField | null
  template?: string | null
}

export interface SecretBinding {
  id: Uuid
  source_id: Uuid
  service_instance_id: Uuid
  variable_name: string
  mode: BindingMode
  field: SecretField | null
  template: string | null
}

export interface BindingView extends SecretBinding {
  project_name: string
  service_name: string
  environment_name: string
  observed_state: ObservedState
}

export interface SourceDetail extends SourceSummary {
  bindings: BindingView[]
}

export interface PlanBinding {
  binding_id: Uuid
  service_instance_id: Uuid
  project_name: string
  service_name: string
  environment_name: string
  variable_name: string
  mode: BindingMode
  current_state: ObservedState
  redeploy: RedeployDecision
  warning: string | null
}

export interface PlanSource {
  service_name: string
  variable_name: string
  current_state: ObservedState
  redeploy: RedeployDecision
}

export interface SecretPlan {
  id: Uuid
  source_id: Uuid
  kind: RotationKind
  /** Só em rotações de fontes personalizadas: o serviço que recebe o novo valor. */
  source: PlanSource | null
  bindings: PlanBinding[]
  warnings: string[]
  created_at: Iso
  expires_at: Iso
}

export interface RotationDetail {
  rotation: SecretRotation
  items: SecretRotationItem[]
  done: boolean
}

export interface DatabaseCandidate {
  railway_service_id: Uuid
  name: string
  image: string | null
  suggested_engine: DatabaseEngine | null
}

export interface EnvironmentCandidates {
  railway_environment_id: Uuid
  name: string
  databases: DatabaseCandidate[]
  buckets: { id: Uuid; name: string }[]
}

export interface NewSecretSource {
  project_id: Uuid
  railway_environment_id: Uuid
  display_name?: string | null
  kind: SourceTarget['kind']
  railway_service_id?: Uuid
  engine?: DatabaseEngine
  railway_bucket_id?: Uuid
  variable_name?: string
  secret_length?: number
  secret_charset?: SecretCharset
}
