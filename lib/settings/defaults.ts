export type KpiDefinition = {
  id: string;
  name: string;
  weight: number;
};

export type WorkspaceSettings = {
  workspaceName: string;
  defaultCycleWeeks: number;
  reminderLeadDays: number;
  kpis: KpiDefinition[];
};

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  workspaceName: "My workspace",
  defaultCycleWeeks: 12,
  reminderLeadDays: 7,
  kpis: [
    { id: "goals", name: "Goals & outcomes", weight: 40 },
    { id: "competencies", name: "Competencies", weight: 35 },
    { id: "values", name: "Values & collaboration", weight: 25 },
  ],
};
