export type Segment = 'radar' | 'legacy' | 'high-score';
export type ReviewSource = 'llm' | 'rule';
export type RepoSource = 'legacy' | 'github' | 'manual';

export interface RepoMetric {
  period: string;
  openrank: number | null;
  stars: number | null;
}

export interface Repo {
  full_name: string;
  owner: string;
  repo: string;
  description: string | null;
  language: string | null;
  stars: number | null;
  openrank: number | null;
  period: string | null;
  tags: string[];
  segments: Segment[];
  source: RepoSource;
  createdAt: string | null;
  pushedAt: string | null;
  addedAt: string | null;
  metrics: RepoMetric[];
  review: string;
  reviewSource: ReviewSource;
}

export interface DatasetMeta {
  generatedAt: string;
  reviewsUpdatedAt?: string;
  counts?: {
    total?: number;
    legacy?: number;
    radar?: number;
    highScore?: number;
    withOpenrank?: number;
    withMetrics?: number;
    languages?: number;
    reviews?: {
      total?: number;
      llm?: number;
      rule?: number;
    };
  };
  sources?: Record<string, unknown>;
  warnings?: string[];
}
