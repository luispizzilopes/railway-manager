import type { CostReport, Dashboard, InstanceCard, Plan, Project, ProjectCost } from '@/shared/api/types'

export const PROJECT: Project = {
  id: 'p-1',
  credential_id: 'c-1',
  railway_project_id: '00000000-0000-4000-8000-000000000001',
  name: 'loja',
  display_name: null,
  description: null,
  created_at: new Date().toISOString(),
  last_synced_at: new Date().toISOString(),
  sync_status: 'ok',
}

export function card(overrides: Partial<InstanceCard>): InstanceCard {
  return {
    id: 'i-1',
    service_name: 'api',
    state: 'running',
    freshness: 'fresh',
    not_found: false,
    last_observed_at: new Date().toISOString(),
    last_sync_error: null,
    latest_deployment_status: 'SUCCESS',
    busy: false,
    ...overrides,
  }
}

export function dashboard(cards: InstanceCard[], overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    generated_at: new Date().toISOString(),
    integration_ready: true,
    credential: null,
    indicators: { projects: 1, instances: cards.length, running: 1, sleeping: 0, stopped: 1, failed: 1, other: 0 },
    projects: [
      {
        project: PROJECT,
        environments: [
          {
            environment: {
              id: 'e-1',
              project_id: 'p-1',
              railway_environment_id: '00000000-0000-4000-8000-000000000010',
              name: 'production',
              is_ephemeral: false,
            },
            instances: cards,
          },
        ],
        custom_domains: [],
        next_action: null,
      },
    ],
    recent_operations: [],
    alerts: [],
    rate_limit: { paused_until: null, remaining: null, limit: null },
    ...overrides,
  }
}

export const PLAN: Plan = {
  plan_id: 'plan-1',
  kind: 'stop',
  scope: 'project',
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 300_000).toISOString(),
  entries: [
    {
      instance_id: 'i-1',
      project_id: 'p-1',
      project_name: 'loja',
      service_name: 'api',
      environment_name: 'production',
      current_state: 'running',
      action: 'will_stop',
      deployments: 1,
      reason_code: null,
      reason: null,
      fails: false,
    },
    {
      instance_id: 'i-2',
      project_id: 'p-1',
      project_name: 'loja',
      service_name: 'worker',
      environment_name: 'production',
      current_state: 'stopped',
      action: 'will_skip',
      deployments: 0,
      reason_code: 'already_in_desired_state',
      reason: 'já está no estado desejado',
      fails: false,
    },
  ],
  estimate: { mutations: 1, reads_per_poll: 1 },
}

export function projectCost(overrides: Partial<ProjectCost> = {}): ProjectCost {
  return {
    project_id: 'p-1',
    railway_project_id: '00000000-0000-4000-8000-000000000001',
    name: 'loja',
    status: 'ok',
    error: null,
    current: 12.5,
    estimated: 30,
    by_resource: { cpu: 8, memory: 3.5, network: 0.5, volume: 0.5 },
    services: [
      { railway_service_id: '00000000-0000-4000-8000-000000000020', service_id: 's-1', name: 'api', managed: true, current: 10, by_resource: { cpu: 7, memory: 2.5, network: 0.5, volume: 0 } },
      { railway_service_id: '00000000-0000-4000-8000-000000000099', service_id: null, name: null, managed: false, current: 2.5, by_resource: { cpu: 1, memory: 1, network: 0, volume: 0.5 } },
    ],
    ...overrides,
  }
}

export function costReport(projects: ProjectCost[] = [projectCost()], overrides: Partial<CostReport> = {}): CostReport {
  const ok = projects.filter((p) => p.status === 'ok')
  const sum = (f: (p: ProjectCost) => number) => ok.reduce((n, p) => n + f(p), 0)
  return {
    read_at: new Date().toISOString(),
    stale: false,
    incomplete: projects.some((p) => p.status !== 'ok'),
    error: null,
    period: { start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z' },
    currency: 'USD',
    totals: {
      current: sum((p) => p.current),
      estimated: sum((p) => p.estimated),
      by_resource: {
        cpu: sum((p) => p.by_resource.cpu),
        memory: sum((p) => p.by_resource.memory),
        network: sum((p) => p.by_resource.network),
        volume: sum((p) => p.by_resource.volume),
      },
    },
    projects,
    ...overrides,
  }
}
