export type ViewId =
  | 'feed'
  | 'signals'
  | 'digest'
  | 'planner';

export type ReliabilityGrade = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type CredibilityScore = 1 | 2 | 3 | 4 | 5 | 6;

export type SignalStatus = 'Verified' | 'Corroborating' | 'Unverified' | 'Disputed';
export type SignalPriority = 'Critical' | 'High' | 'Routine';
export type SignalCategory =
  | 'Deal'
  | 'Job'
  | 'Security'
  | 'AI'
  | 'Tools'
  | 'Hardware'
  | 'Industry'
  | 'Money'
  | 'Education';

export type NodeKind =
  | 'Automated Sensor'
  | 'Field Informant'
  | 'Webhook Relay'
  | 'Open Registry';

export type ShiftRegion = 'Americas' | 'EMEA' | 'APAC' | 'Always-On Bot';

export type NodeStatus = 'Active' | 'Probation' | 'Quarantined';
export type SensorHealth = 'Healthy' | 'Degraded' | 'Failing' | 'Manual';

export interface IntelligenceNode {
  id: string;
  codename: string;
  kind: NodeKind;
  region: ShiftRegion;
  channel: string;
  feedUrl?: string;
  defaultCategory?: SignalCategory;
  reliability: ReliabilityGrade;
  verifiedCount: number;
  falseCount: number;
  status: NodeStatus;
  health: SensorHealth;
  shiftStartUtc: number; // 0-23
  shiftEndUtc: number;   // 0-23
  specialty: string;
  lastReportIso: string;
  lastPolledIso?: string;
  /** Minimum minutes between automatic polls of this sensor. */
  pollMinutes?: number;
  /** Keyword-search sensor: every item it returns counts as an edge hit. */
  edgeRadar?: boolean;
  lastError?: string | null;
  itemsIngested: number;
}

export interface SignalItem {
  id: string;
  contentHash: string;
  title: string;
  summary: string;
  rawEvidence: string;
  sourceUrl?: string;
  category: SignalCategory;
  priority: SignalPriority;
  status: SignalStatus;
  sourceNodeId: string;
  corroboratingNodeIds: string[];
  reliability: ReliabilityGrade;
  credibility: CredibilityScore;
  linkedDossierId: string | null;
  region: string;
  createdAtIso: string;
  disputeNote?: string;
  autoMatchedKeywords?: string[];
  /** The watch keyword (or radar) that makes this an edge hit, if any. */
  edgeMatch?: string;
  /** Classifier/source tags (e.g. "zero-day", "open-weight", "scholarship"). */
  tags?: string[];
  /** Source-native score when available (HN points, likes, reactions). */
  points?: number;
  /** Source-native comment count when available. */
  comments?: number;
  /** 1.2m Router confidence in the niche assignment, 0..1. */
  routeConfidence?: number;
  /** Why 1.2m AutoTriage acted on this signal (auto-verified etc.), if any. */
  autoNote?: string;
}

export type EntityType = 'Organization' | 'Key Figure' | 'Facility' | 'Topic';

export interface DossierEntity {
  id: string;
  name: string;
  type: EntityType;
  region: string;
  summary: string;
  aliases: string[];
  relatedEntityIds: string[];
  riskLevel: 'Watch' | 'Elevated' | 'Priority';
  updatedAtIso: string;
}

export type AlertFormat = 'discord' | 'slack' | 'telegram' | 'email' | 'generic';
export type AlertRule =
  | 'critical_only'
  | 'verified_high'
  | 'dossier_match'
  | 'all_ingested'
  | 'daily_digest'
  | 'edge_matches';

export interface AlertChannel {
  id: string;
  name: string;
  format: AlertFormat;
  webhookUrl: string;
  rule: AlertRule;
  enabled: boolean;
  lastDispatchedIso?: string | null;
  lastStatus?: string | null;
}

export interface DispatchLog {
  id: string;
  channelName: string;
  signalId: string;
  signalTitle: string;
  ok: boolean;
  detail: string;
  timestampIso: string;
}

export interface PollerState {
  running: boolean;
  intervalSeconds: number;
  lastCycleIso: string | null;
  nextCycleIso: string | null;
  totalCycles: number;
  isPollingNow: boolean;
}

export interface WorkspaceSnapshot {
  completedStepIds: string[];
  nodes: IntelligenceNode[];
  signals: SignalItem[];
  dossiers: DossierEntity[];
  alertChannels: AlertChannel[];
  dispatchLogs: DispatchLog[];
  watchKeywords: string[];
  scaleTier: ScaleTier;
  domainFocus: DomainFocus;
  digestHourLocal: number;
  poller: PollerState;
  ingestEndpointInfo: {
    tokenConfiguredViaEnv: boolean;
    activeToken: string;
    ingestPath: string;
  };
}

export interface ArchitectureLayer {
  id: string;
  stepNumber: string;
  title: string;
  haoParallel: string;
  shortDesc: string;
  mechanism: string;
  realWorldStack: {
    role: string;
    tools: string;
    purpose: string;
  }[];
  keyRules: string[];
  failureMode: string;
  mitigation: string;
}

export interface RoadmapStep {
  id: string;
  phase: string;
  timeframe: string;
  title: string;
  deliverable: string;
  details: string;
}

export type ScaleTier = 'solo' | 'guild' | 'command';
export type DomainFocus = 'market' | 'local' | 'supply' | 'osint';

export interface StackRecommendation {
  layer: string;
  tool: string;
  why: string;
  monthlyUsd: string;
}
