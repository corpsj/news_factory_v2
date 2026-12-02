-- 뉴스팩토리 D1 스키마 (Supabase Postgres에서 이전)
-- uuid → TEXT(앱에서 생성, 기본값은 UUIDv4 형식), jsonb/배열 → JSON TEXT,
-- timestamptz → ISO8601(UTC, Z) TEXT, boolean → INTEGER(0/1).
-- 임베딩(pgvector)은 어디서도 검색에 쓰이지 않아 제거했다.

CREATE TABLE press_releases (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  origin_id TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  link TEXT NOT NULL,
  images TEXT NOT NULL DEFAULT '[]',
  attachments TEXT NOT NULL DEFAULT '[]',
  published_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'collected' CHECK (status IN ('collected', 'embedded', 'processed', 'failed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  processed_at TEXT
);

CREATE TABLE articles (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  press_release_id TEXT NOT NULL REFERENCES press_releases(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subtitle TEXT,
  body TEXT NOT NULL,
  images TEXT NOT NULL DEFAULT '[]',
  category TEXT NOT NULL CHECK (category IN ('economy', 'politics', 'society', 'sports', 'culture', 'opinion', 'editorial', 'press_release')),
  source TEXT NOT NULL,
  source_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'generated' CHECK (status IN ('generated', 'available', 'distributed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE clients (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  name TEXT NOT NULL,
  api_key_hash TEXT NOT NULL UNIQUE,
  webhook_url TEXT,
  webhook_secret TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  api_key_prefix TEXT,
  api_key_last4 TEXT,
  description TEXT,
  last_used_at TEXT,
  request_count INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT
);

CREATE TABLE crawl_logs (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  site_name TEXT NOT NULL,
  site_url TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'partial')),
  articles_found INTEGER NOT NULL DEFAULT 0,
  articles_new INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at TEXT
);

CREATE TABLE delivery_logs (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  article_ids TEXT NOT NULL DEFAULT '[]',
  article_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'success',
  error_message TEXT,
  delivered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE crawl_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled_site_ids TEXT NOT NULL DEFAULT '[]',
  schedule_hours TEXT NOT NULL DEFAULT '[6,12,18]',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO crawl_settings (id, enabled_site_ids, schedule_hours) VALUES (
  1,
  '["gwangju-city","donggu","seogu","namgu","bukgu","gwangsan","jeonnam-province","mokpo","yeosu","suncheon","naju","gwangyang","damyang","gokseong","gurye","goheung","boseong","hwasun","jangheung","gangjin","haenam","muan","hampyeong","yeonggwang","jangseong","wando","shinan"]',
  '[6,12,18]'
);

CREATE INDEX idx_press_releases_source ON press_releases(source);
CREATE INDEX idx_press_releases_published_at ON press_releases(published_at DESC);
CREATE INDEX idx_press_releases_status ON press_releases(status);
CREATE INDEX idx_articles_press_release_id ON articles(press_release_id);
CREATE INDEX idx_articles_category ON articles(category);
CREATE INDEX idx_articles_status_created ON articles(status, created_at DESC);
CREATE INDEX idx_articles_source ON articles(source);
CREATE INDEX idx_clients_is_active ON clients(is_active);
CREATE INDEX idx_clients_api_key_prefix ON clients(api_key_prefix) WHERE api_key_prefix IS NOT NULL;
CREATE INDEX idx_crawl_logs_started_at ON crawl_logs(started_at DESC);
CREATE INDEX idx_crawl_logs_site_completed ON crawl_logs(site_name, completed_at DESC);
CREATE INDEX idx_delivery_logs_client_id ON delivery_logs(client_id);
CREATE INDEX idx_delivery_logs_delivered_at ON delivery_logs(delivered_at DESC);
