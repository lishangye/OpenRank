import type { Domain } from '../types';

/**
 * Lightweight, dependency-free domain classifier for developer GitHub repos.
 * Mirrors the catalog's taxonomy and keyword spirit (scripts/lib/domain.mjs)
 * so developer profiles and `#/repo/*` entries speak the same domain language.
 */

export const DEV_DOMAIN_ORDER: Domain[] = [
  'ai',
  'frontend',
  'backend',
  'database',
  'devops',
  'mobile',
  'learning',
  'tools',
  'other',
];

const RULES: Array<{ key: Domain; keywords: string[] }> = [
  {
    key: 'learning',
    keywords: [
      'awesome', 'tutorial', 'tutorials', 'course', 'courses', 'curriculum', 'roadmap',
      'interview', 'leetcode', 'algorithm', 'algorithms', 'beginner', 'beginners', 'learning',
      'learn', 'guide', 'primer', 'system-design', 'build-your-own', 'free-programming',
      '100-days', 'coding-interview', 'cheatsheet', 'cheat-sheet', 'patterns', 'weekly',
      'book', 'books', 'papers', 'notes', '教程', '学习', '面试', '算法', '入门', '指南',
      '资源', '笔记', '课程',
    ],
  },
  {
    key: 'ai',
    keywords: [
      'ai', 'llm', 'llms', 'gpt', 'agent', 'agents', 'openai', 'anthropic', 'langchain',
      'langgraph', 'llama', 'llama.cpp', 'vllm', 'ggml', 'diffusion', 'diffusers',
      'transformer', 'transformers', 'pytorch', 'tensorflow', 'machine-learning',
      'deep-learning', 'deep learning', 'machine learning', 'deepseek', 'whisper', 'speech',
      'vision', 'yolo', 'ultralytics', 'rag', 'embedding', 'embeddings', 'vector',
      'inference', 'neural', 'stable-diffusion', 'comfyui', 'ollama', 'generative',
      'huggingface', 'mlflow', 'scikit-learn', 'jax', 'nanogpt', 'litellm', 'langfuse',
      'lobe-chat', 'autogen', 'llama_index', 'chroma', 'milvus', 'qdrant', 'pgvector',
      'haystack', 'prompt-engineering', 'fine-tuning', 'model', '大模型', '模型', '智能体',
      '机器学习', '深度学习', '语音识别', '人工智能',
    ],
  },
  {
    key: 'mobile',
    keywords: [
      'android', 'ios', 'mobile', 'flutter', 'react-native', 'swift', 'kotlin', 'dart',
      'expo', 'capacitor', 'ionic', 'retrofit', 'okhttp', 'rxjava', 'rxswift', 'alamofire',
      'lottie', 'kivy', 'snapkit', 'compose-multiplatform', 'apk', 'xamarin', '移动端',
      '安卓', '小程序',
    ],
  },
  {
    key: 'database',
    keywords: [
      'database', 'databases', 'db', 'sql', 'nosql', 'redis', 'postgres', 'postgresql',
      'mysql', 'mongodb', 'clickhouse', 'elasticsearch', 'cassandra', 'hbase', 'neo4j',
      'duckdb', 'sqlite', 'tidb', 'cockroach', 'influxdb', 'timescale', 'timescaledb',
      'meilisearch', 'typesense', 'etcd', 'minio', 'vitess', 'starrocks', 'doris', 'dgraph',
      'object-storage', 'storage', 'search-engine', 'olap', '数据库', '存储',
    ],
  },
  {
    key: 'devops',
    keywords: [
      'docker', 'kubernetes', 'k8s', 'container', 'containers', 'helm', 'terraform',
      'vault', 'consul', 'ansible', 'prometheus', 'grafana', 'istio', 'argo', 'argocd',
      'opentelemetry', 'nix', 'nixos', 'systemd', 'linux', 'traefik', 'caddy', 'k3s',
      'trivy', 'devops', 'cloud-native', 'observability', 'monitoring', 'deploy',
      'deployment', 'infrastructure', 'infra', 'serverless', 'sre', '运维', '云原生',
      '容器', '部署', '监控', '基础设施',
    ],
  },
  {
    key: 'frontend',
    keywords: [
      'react', 'vue', 'vuejs', 'angular', 'svelte', 'next.js', 'nuxt', 'astro', 'tailwind',
      'tailwindcss', 'css', 'frontend', 'front-end', 'component', 'components', 'ui', 'dom',
      'browser', 'vite', 'webpack', 'storybook', 'design-system', 'ant-design',
      'material-ui', 'd3', 'three.js', 'excalidraw', 'bootstrap', 'shadcn', 'element-plus',
      'pinia', 'redux', 'jquery', 'web', '前端', '组件', '可视化', '页面',
    ],
  },
  {
    key: 'backend',
    keywords: [
      'backend', 'server', 'api', 'http', 'rpc', 'microservice', 'microservices',
      'gateway', 'framework', 'django', 'flask', 'express', 'nestjs', 'spring',
      'spring-boot', 'gin', 'fiber', 'rails', 'laravel', 'symfony', 'grpc', 'envoy',
      'proxy', 'queue', 'message-queue', 'streaming', 'kafka', 'flink', 'spark', 'dubbo',
      'quarkus', 'fastapi', 'uvicorn', 'requests', 'graphql', 'prisma', 'hasura',
      'airflow', '后端', '服务端', '网关', '消息队列', '计算引擎',
    ],
  },
  {
    key: 'tools',
    keywords: [
      'cli', 'command-line', 'terminal', 'editor', 'ide', 'git', 'lint', 'linter',
      'formatter', 'prettier', 'eslint', 'biome', 'oxc', 'bun', 'pnpm', 'npm', 'yarn',
      'package-manager', 'build-tool', 'bundler', 'testing', 'test', 'vitest', 'jest',
      'playwright', 'cypress', 'debug', 'devtools', 'developer-tools', 'vscode', 'neovim',
      'vim', 'tmux', 'fzf', 'ripgrep', 'lazygit', 'starship', 'tldr', 'goreleaser',
      'helix', 'zellij', 'puppeteer', '工具', '命令行', '编辑器', '插件', '开发工具',
    ],
  },
];

const FULL_NAME_HINTS: Record<string, Domain> = {
  'digitalplatdev/freedomain': 'learning',
  'denoland/deno': 'tools',
  'nodejs/node': 'tools',
  'golang/go': 'tools',
  'microsoft/powertoys': 'tools',
  'rust-lang/rust': 'tools',
  'microsoft/typescript': 'tools',
  'godotengine/godot': 'tools',
  'rustdesk/rustdesk': 'tools',
  'massgravel/microsoft-activation-scripts': 'tools',
  'nvbn/thefuck': 'tools',
  'github/gitignore': 'tools',
  'langgenius/dify': 'ai',
  'mtdvio/every-programmer-should-know': 'learning',
  'goldbergyoni/nodebestpractices': 'learning',
  'iptv-org/iptv': 'learning',
  'ryanmcdermott/clean-code-javascript': 'learning',
  'public-apis/public-apis': 'learning',
  'chalalangelo/30-seconds-of-code': 'learning',
  'betaflight/betaflight': 'devops',
  'nasa/fprime': 'devops',
  'shirou/gopsutil': 'devops',
  'libevent/libevent': 'backend',
};

const LANGUAGE_HINTS: Partial<Record<Domain, string[]>> = {
  frontend: ['CSS', 'SCSS', 'HTML'],
  mobile: ['Swift', 'Kotlin', 'Dart', 'Objective-C'],
  backend: ['PHP', 'Ruby', 'Java', 'Scala'],
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keywordMatches(haystack: string, keyword: string): boolean {
  if (/[\u4e00-\u9fff]/.test(keyword) || /[.\-/]/.test(keyword)) {
    return haystack.includes(keyword);
  }
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(keyword)}([^a-z0-9]|$)`, 'i');
  return pattern.test(haystack);
}

export interface DevDomainInput {
  full_name?: string | null;
  name?: string | null;
  description?: string | null;
  language?: string | null;
  topics?: string[] | null;
  tags?: string[] | null;
  domain?: Domain | null;
}

/**
 * Deterministic keyword classifier over repo name/description/language/topics.
 * Preserves an existing known `domain` field by default (same contract as the
 * catalog classifier); pass `respectExisting: false` to force reclassification.
 */
export function classifyDevRepo(
  repo: DevDomainInput | null | undefined,
  { respectExisting = true }: { respectExisting?: boolean } = {},
): Domain {
  const safe = repo && typeof repo === 'object' ? repo : {};
  if (respectExisting && safe.domain && DEV_DOMAIN_ORDER.includes(safe.domain)) {
    return safe.domain;
  }

  const tags = Array.isArray(safe.topics)
    ? safe.topics.filter((tag): tag is string => typeof tag === 'string')
    : Array.isArray(safe.tags)
      ? safe.tags.filter((tag): tag is string => typeof tag === 'string')
      : [];
  const normalizedTags = tags.map((tag) => tag.toLowerCase());
  const fullName = typeof safe.full_name === 'string' ? safe.full_name.toLowerCase() : '';
  if (FULL_NAME_HINTS[fullName]) return FULL_NAME_HINTS[fullName];
  const description = typeof safe.description === 'string' ? safe.description.toLowerCase() : '';
  const name = typeof safe.name === 'string' ? safe.name.toLowerCase() : '';
  const language = typeof safe.language === 'string' ? safe.language : '';

  let best: Domain = 'other';
  let bestScore = 0;
  for (const rule of RULES) {
    let score = 0;
    for (const keyword of rule.keywords) {
      const kw = keyword.toLowerCase();
      if (normalizedTags.some((tag) => tag === kw || tag.includes(kw))) score += 4;
      if (keywordMatches(fullName, kw)) score += 3;
      if (name && keywordMatches(name, kw)) score += 1;
      if (keywordMatches(description, kw)) score += 2;
    }
    const languageHints = LANGUAGE_HINTS[rule.key];
    if (languageHints && language && languageHints.includes(language)) score += 1;
    if (score > bestScore) {
      best = rule.key;
      bestScore = score;
    }
  }
  return best;
}
