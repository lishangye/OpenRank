/**
 * Deterministic domain classification for the catalog.
 * Pure module — no Node/network dependencies, safe to import from tests and frontend-adjacent scripts.
 */

export const DOMAIN_CATALOG = [
  { key: 'ai', labelZh: 'AI / LLM', labelEn: 'AI / LLM' },
  { key: 'frontend', labelZh: '前端', labelEn: 'Frontend' },
  { key: 'backend', labelZh: '后端', labelEn: 'Backend' },
  { key: 'database', labelZh: '数据库', labelEn: 'Database' },
  { key: 'devops', labelZh: 'DevOps / 系统', labelEn: 'DevOps / Systems' },
  { key: 'mobile', labelZh: '移动端', labelEn: 'Mobile' },
  { key: 'learning', labelZh: '学习 / 资源', labelEn: 'Learning / Resources' },
  { key: 'tools', labelZh: '开发工具', labelEn: 'Developer Tools' },
  { key: 'other', labelZh: '其他', labelEn: 'Other' },
];

export const ALLOWED_DOMAINS = DOMAIN_CATALOG.map((item) => item.key);

/**
 * A few well-known projects whose name/description does not contain clear domain
 * keywords (e.g. programming languages/runtimes and curated resource lists).
 */
const FULL_NAME_DOMAIN_HINTS = {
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

export const DOMAIN_LABELS = Object.fromEntries(
  DOMAIN_CATALOG.map((item) => [item.key, item.labelZh]),
);

export const DOMAIN_LABELS_EN = Object.fromEntries(
  DOMAIN_CATALOG.map((item) => [item.key, item.labelEn]),
);

/**
 * Keyword rules. Each keyword is matched case-insensitively against the
 * repository's tags, full_name, description and language. Chinese keywords
 * are matched as plain substrings, English keywords as word-ish boundaries.
 */
const DOMAIN_RULES = [
  {
    key: 'learning',
    keywords: [
      'awesome',
      'tutorial',
      'tutorials',
      'course',
      'courses',
      'curriculum',
      'roadmap',
      'interview',
      'leetcode',
      'algorithm',
      'algorithms',
      'beginners',
      'beginner',
      'learning',
      'learn',
      'guide',
      'primer',
      'system-design',
      'build-your-own',
      'free-programming',
      '100-days',
      'coding-interview',
      'cheatsheet',
      'cheat-sheet',
      'patterns',
      'weekly',
      'book',
      'books',
      'papers',
      '教程',
      '学习',
      '面试',
      '算法',
      '入门',
      '指南',
      '资源',
      '笔记',
      '课程',
    ],
  },
  {
    key: 'ai',
    keywords: [
      'ai',
      'llm',
      'llms',
      'gpt',
      'agent',
      'agents',
      'openai',
      'anthropic',
      'langchain',
      'langgraph',
      'llama',
      'llama.cpp',
      'vllm',
      'ggml',
      'diffusion',
      'diffusers',
      'transformer',
      'transformers',
      'pytorch',
      'tensorflow',
      'machine-learning',
      'deep-learning',
      'deep learning',
      'machine learning',
      'deepseek',
      'whisper',
      'speech',
      'audio',
      'vision',
      'yolo',
      'ultralytics',
      'rag',
      'embedding',
      'embeddings',
      'vector',
      'inference',
      'neural',
      'stable-diffusion',
      'comfyui',
      'ollama',
      'generative',
      'huggingface',
      'mlflow',
      'scikit-learn',
      'jax',
      'nanogpt',
      'litellm',
      'langfuse',
      'lobe-chat',
      'autogen',
      'llama_index',
      'chroma',
      'milvus',
      'qdrant',
      'pgvector',
      'haystack',
      'prompt-engineering',
      'fine-tuning',
      'training',
      'model',
      '大模型',
      '模型',
      '智能体',
      '机器学习',
      '深度学习',
      '语音识别',
      '人工智能',
    ],
  },
  {
    key: 'mobile',
    keywords: [
      'android',
      'ios',
      'mobile',
      'flutter',
      'react-native',
      'swift',
      'kotlin',
      'dart',
      'expo',
      'capacitor',
      'ionic',
      'retrofit',
      'okhttp',
      'rxjava',
      'rxswift',
      'alamofire',
      'hermes',
      'lottie',
      'ncnn',
      'kivy',
      'snapkit',
      'compose-multiplatform',
      'apk',
      'xamarin',
      '移动端',
      '安卓',
      '小程序',
    ],
  },
  {
    key: 'database',
    keywords: [
      'database',
      'databases',
      'db',
      'sql',
      'nosql',
      'redis',
      'postgres',
      'postgresql',
      'mysql',
      'mongodb',
      'clickhouse',
      'elasticsearch',
      'cassandra',
      'hbase',
      'neo4j',
      'duckdb',
      'sqlite',
      'tidb',
      'cockroach',
      'influxdb',
      'timescale',
      'timescaledb',
      'meilisearch',
      'typesense',
      'etcd',
      'minio',
      'vitess',
      'starrocks',
      'doris',
      'dgraph',
      'object-storage',
      'storage',
      'search-engine',
      'olap',
      '数据库',
      '存储',
    ],
  },
  {
    key: 'devops',
    keywords: [
      'docker',
      'kubernetes',
      'k8s',
      'container',
      'containers',
      'helm',
      'terraform',
      'vault',
      'consul',
      'ansible',
      'prometheus',
      'grafana',
      'istio',
      'argo',
      'argocd',
      'opentelemetry',
      'nix',
      'nixos',
      'systemd',
      'linux',
      'traefik',
      'caddy',
      'k3s',
      'trivy',
      'devops',
      'cloud-native',
      'observability',
      'monitoring',
      'deploy',
      'deployment',
      'infrastructure',
      'infra',
      'kubernetes',
      'serverless',
      'sre',
      '运维',
      '云原生',
      '容器',
      '部署',
      '监控',
      '基础设施',
    ],
  },
  {
    key: 'frontend',
    keywords: [
      'react',
      'vue',
      'vuejs',
      'angular',
      'svelte',
      'next.js',
      'nuxt',
      'astro',
      'tailwind',
      'tailwindcss',
      'css',
      'frontend',
      'front-end',
      'component',
      'components',
      'ui',
      'dom',
      'browser',
      'vite',
      'webpack',
      'storybook',
      'design-system',
      'ant-design',
      'material-ui',
      'd3',
      'three.js',
      'excalidraw',
      'bootstrap',
      'shadcn',
      'element-plus',
      'pinia',
      'redux',
      'jquery',
      'web',
      '前端',
      '组件',
      '可视化',
      '页面',
    ],
  },
  {
    key: 'backend',
    keywords: [
      'backend',
      'server',
      'api',
      'http',
      'rpc',
      'microservice',
      'microservices',
      'gateway',
      'framework',
      'django',
      'flask',
      'express',
      'nestjs',
      'spring',
      'spring-boot',
      'gin',
      'fiber',
      'rails',
      'laravel',
      'symfony',
      'grpc',
      'envoy',
      'proxy',
      'queue',
      'message-queue',
      'streaming',
      'kafka',
      'flink',
      'spark',
      'dubbo',
      'quarkus',
      'fastapi',
      'uvicorn',
      'requests',
      'graphql',
      'prisma',
      'hasura',
      'airflow',
      '后端',
      '服务端',
      '网关',
      '消息队列',
      '计算引擎',
    ],
  },
  {
    key: 'tools',
    keywords: [
      'cli',
      'command-line',
      'terminal',
      'editor',
      'ide',
      'git',
      'lint',
      'linter',
      'formatter',
      'prettier',
      'eslint',
      'biome',
      'oxc',
      'bun',
      'pnpm',
      'npm',
      'yarn',
      'package-manager',
      'build-tool',
      'bundler',
      'testing',
      'test',
      'vitest',
      'jest',
      'playwright',
      'cypress',
      'debug',
      'devtools',
      'developer-tools',
      'vscode',
      'neovim',
      'vim',
      'tmux',
      'fzf',
      'ripgrep',
      'lazygit',
      'starship',
      'tldr',
      'goreleaser',
      'helix',
      'zellij',
      'puppeteer',
      '工具',
      '命令行',
      '编辑器',
      '插件',
      '开发工具',
    ],
  },
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keywordMatches(haystack, keyword) {
  if (/[\u4e00-\u9fff]/.test(keyword) || /[.\-/]/.test(keyword)) {
    return haystack.includes(keyword);
  }
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(keyword)}([^a-z0-9]|$)`, 'i');
  return pattern.test(haystack);
}

const LANGUAGE_HINTS = {
  frontend: ['CSS', 'SCSS', 'HTML'],
  mobile: ['Swift', 'Kotlin', 'Dart', 'Objective-C'],
  backend: ['PHP', 'Ruby', 'Java', 'Scala'],
};

/**
 * Classify a repository into one of the catalog domains.
 * If the repo already carries a valid `domain` field (curated entries), it is preserved.
 * Pass `{ respectExisting: false }` to force keyword classification.
 */
export function classifyDomain(repo, { respectExisting = true } = {}) {
  const safe = repo && typeof repo === 'object' ? repo : {};
  if (respectExisting && ALLOWED_DOMAINS.includes(safe.domain)) {
    return safe.domain;
  }

  const tags = Array.isArray(safe.tags)
    ? safe.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.toLowerCase())
    : [];
  const name = typeof safe.full_name === 'string' ? safe.full_name.toLowerCase() : '';
  if (FULL_NAME_DOMAIN_HINTS[name]) return FULL_NAME_DOMAIN_HINTS[name];
  const description = typeof safe.description === 'string' ? safe.description.toLowerCase() : '';
  const language = typeof safe.language === 'string' ? safe.language : '';

  const scores = new Map();
  for (const rule of DOMAIN_RULES) {
    let score = 0;
    for (const keyword of rule.keywords) {
      const kw = keyword.toLowerCase();
      if (tags.some((tag) => tag === kw || tag.includes(kw))) score += 4;
      if (keywordMatches(name, kw)) score += 3;
      if (keywordMatches(description, kw)) score += 2;
    }
    for (const [domain, langs] of Object.entries(LANGUAGE_HINTS)) {
      if (domain === rule.key && langs.includes(language)) score += 1;
    }
    if (score > 0) scores.set(rule.key, score);
  }

  // Tie-break with the deterministic rule order above.
  let best = 'other';
  let bestScore = 0;
  for (const rule of DOMAIN_RULES) {
    const score = scores.get(rule.key) ?? 0;
    if (score > bestScore) {
      best = rule.key;
      bestScore = score;
    }
  }
  return best;
}
