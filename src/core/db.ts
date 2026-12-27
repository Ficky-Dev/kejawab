import Database from "better-sqlite3";
export function open(path = process.env.DB_PATH || "knowledge.sqlite") {
  const db = new Database(path);
  db.pragma("journal_mode=WAL");
  db.pragma("foreign_keys=ON");
  db.transaction(() => {
    const v = db.pragma("user_version", { simple: true });
    if (v === 12) return;
    if (
      v !== 11 &&
      v !== 10 &&
      v !== 9 &&
      v !== 8 &&
      v !== 7 &&
      v !== 6 &&
      v !== 5 &&
      v !== 0 &&
      v !== 1 &&
      v !== 2 &&
      v !== 3 &&
      v !== 4
    )
      throw Error("Unsupported database version");
    if (v === 0)
      db.exec(`
CREATE TABLE users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,name TEXT,role TEXT CHECK(role IN ('admin','editor','viewer')),created_at DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE api_keys(id INTEGER PRIMARY KEY,user_id REFERENCES users(id),name TEXT,key_hash TEXT UNIQUE,prefix TEXT,created_at DEFAULT CURRENT_TIMESTAMP,last_used_at TEXT,revoked_at TEXT);
CREATE TABLE projects(id INTEGER PRIMARY KEY,slug TEXT UNIQUE,name TEXT,description TEXT,visibility TEXT CHECK(visibility IN ('public','restricted')));
CREATE TABLE project_members(project_id REFERENCES projects(id),user_id REFERENCES users(id),PRIMARY KEY(project_id,user_id));
CREATE TABLE articles(id INTEGER PRIMARY KEY,project_id REFERENCES projects(id),slug TEXT UNIQUE,title TEXT,body_md TEXT,status TEXT CHECK(status IN ('draft','published','archived')),owner TEXT,effective_date TEXT,version INTEGER,created_at DEFAULT CURRENT_TIMESTAMP,updated_at DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE tags(id INTEGER PRIMARY KEY,name TEXT UNIQUE);
CREATE TABLE article_tags(article_id REFERENCES articles(id),tag_id REFERENCES tags(id),PRIMARY KEY(article_id,tag_id));
CREATE VIEW docs AS SELECT a.*,p.slug project,(SELECT json_group_array(t.name) FROM article_tags at JOIN tags t ON t.id=at.tag_id WHERE at.article_id=a.id) tags FROM articles a JOIN projects p ON p.id=a.project_id;
CREATE TABLE sections(id INTEGER PRIMARY KEY,article_id REFERENCES articles(id),anchor TEXT,heading TEXT,heading_path TEXT,position INTEGER,body_md TEXT,UNIQUE(article_id,anchor));
CREATE VIRTUAL TABLE sections_fts USING fts5(title,heading_path,body,tokenize='unicode61 remove_diacritics 2');
CREATE TABLE revisions(id INTEGER PRIMARY KEY,article_id REFERENCES articles(id),version INTEGER,title TEXT,body_md TEXT,tags TEXT,metadata TEXT,author_user_id REFERENCES users(id),api_key_id REFERENCES api_keys(id),note TEXT,created_at DEFAULT CURRENT_TIMESTAMP,UNIQUE(article_id,version));
CREATE TRIGGER immutable BEFORE UPDATE ON revisions BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE TRIGGER permanent BEFORE DELETE ON revisions BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE TABLE proposals(id INTEGER PRIMARY KEY,article_id REFERENCES articles(id),project_id REFERENCES projects(id),base_version INTEGER,content TEXT,note TEXT,author_user_id REFERENCES users(id),api_key_id REFERENCES api_keys(id),status TEXT DEFAULT 'pending',reviewed_by REFERENCES users(id),reviewed_at TEXT);
`);
    if (v < 2)
      db.exec(`
CREATE TABLE vectors(key TEXT PRIMARY KEY, embedding BLOB NOT NULL);
CREATE TABLE chunks(section_id INTEGER REFERENCES sections(id) ON DELETE CASCADE, config TEXT NOT NULL, key TEXT NOT NULL, input TEXT NOT NULL, PRIMARY KEY(section_id,config,key));
CREATE INDEX chunk_key ON chunks(key);
`);
    db.exec(`CREATE TABLE IF NOT EXISTS uploads(name TEXT PRIMARY KEY,project_id INTEGER NOT NULL REFERENCES projects(id),mime TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,conversation TEXT NOT NULL,user_id INTEGER NOT NULL REFERENCES users(id),question TEXT NOT NULL,status TEXT NOT NULL,result TEXT NOT NULL,latency_ms INTEGER,tokens INTEGER,feedback TEXT CHECK(feedback IN ('up','down')),comment TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS conversations ON chat_logs(user_id,conversation,id);
    CREATE TABLE IF NOT EXISTS import_logs(id INTEGER PRIMARY KEY,tokens INTEGER NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS reports(
      id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL CHECK(reason IN ('wrong','incomplete','wrong_sop','should_answer','other')),
      note TEXT NOT NULL, snapshot TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','fixed','not_a_problem')),
      resolution TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      closed_at TEXT, closed_by INTEGER REFERENCES users(id));
    CREATE UNIQUE INDEX IF NOT EXISTS open_report ON reports(chat_id) WHERE status='new';
    CREATE TABLE IF NOT EXISTS chat_summaries(id INTEGER PRIMARY KEY,conversation TEXT NOT NULL,user_id INTEGER NOT NULL,covered INTEGER NOT NULL,newest INTEGER NOT NULL,summary TEXT NOT NULL,before INTEGER NOT NULL,after INTEGER NOT NULL,model TEXT,input_tokens INTEGER,output_tokens INTEGER,tokens INTEGER NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS summaries ON chat_summaries(user_id,conversation,id);
    CREATE TRIGGER IF NOT EXISTS forget_history AFTER DELETE ON chat_logs BEGIN
      DELETE FROM chat_summaries WHERE user_id=OLD.user_id AND conversation=OLD.conversation AND (covered>=OLD.id OR newest=OLD.id);
    END;
    CREATE TABLE IF NOT EXISTS chat_images(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,chat_id INTEGER REFERENCES chat_logs(id) ON DELETE CASCADE,mime TEXT NOT NULL,position INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS turn_images ON chat_images(chat_id,position);
    CREATE TABLE IF NOT EXISTS discarded_images(id TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS discard_image AFTER DELETE ON chat_images BEGIN
      INSERT INTO discarded_images VALUES(old.id);
    END;
    PRAGMA user_version=12;`);
    if (
      !db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='activity'",
        )
        .get()
    )
      db.exec(`
      CREATE TABLE activity(
        id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        user_id INTEGER, actor TEXT, via TEXT CHECK(via IN ('web','api_key','cli')), key_name TEXT,
        action TEXT NOT NULL, target_type TEXT, target_id INTEGER, target_label TEXT,
        detail TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(detail)));
      CREATE INDEX activity_recent ON activity(created_at DESC,id DESC);
      CREATE TRIGGER activity_update BEFORE UPDATE ON activity BEGIN SELECT raise(ABORT,'immutable'); END;
      CREATE TRIGGER activity_delete BEFORE DELETE ON activity
        WHEN OLD.action NOT IN ('signed_in','signed_out','sign_in_failed') OR OLD.created_at>=datetime('now','-90 days')
        BEGIN SELECT raise(ABORT,'immutable'); END;
      INSERT INTO activity(created_at,user_id,actor,action,target_type,target_id,target_label,detail)
      SELECT r.created_at,p.reviewed_by,u.name,'published','sop',a.id,r.title,
        json_object('slug',a.slug,'version',r.version,'kind',CASE WHEN r.version=1 THEN 'new' ELSE 'updated' END,'note',r.note,'author',author.name,'authorId',r.author_user_id)
      FROM revisions r JOIN articles a ON a.id=r.article_id LEFT JOIN users author ON author.id=r.author_user_id
      LEFT JOIN proposals p ON p.status='published' AND p.base_version=r.version-1 AND
        (p.article_id=a.id OR (r.version=1 AND p.article_id IS NULL AND json_extract(p.content,'$.slug')=a.slug))
      LEFT JOIN users u ON u.id=p.reviewed_by
      UNION ALL
      SELECT p.reviewed_at,p.reviewed_by,u.name,'rejected','proposal',p.id,json_extract(p.content,'$.title'),
        json_object('slug',a.slug)
      FROM proposals p LEFT JOIN users u ON u.id=p.reviewed_by LEFT JOIN articles a ON a.id=p.article_id
      WHERE p.status='rejected' AND p.reviewed_at IS NOT NULL ORDER BY 1;`);
    for (const table of ["chat_logs", "import_logs"]) {
      if (
        !db
          .prepare(
            `SELECT 1 FROM pragma_table_info('${table}') WHERE name='model'`,
          )
          .get()
      )
        db.exec(`ALTER TABLE ${table} ADD COLUMN model TEXT;
          ALTER TABLE ${table} ADD COLUMN input_tokens INTEGER;
          ALTER TABLE ${table} ADD COLUMN output_tokens INTEGER;`);
    }
    if (
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('chat_logs') WHERE name='trace'",
        )
        .get()
    )
      db.exec("ALTER TABLE chat_logs ADD COLUMN trace TEXT");
    if (
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('chat_logs') WHERE name='cache_key'",
        )
        .get()
    )
      db.exec(`ALTER TABLE chat_logs ADD COLUMN cache_key TEXT;
        ALTER TABLE chat_logs ADD COLUMN saved INTEGER;
        CREATE INDEX chat_cache ON chat_logs(cache_key);`);
    if (
      !db
        .prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='active'")
        .get()
    )
      db.exec("ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1");
    if (
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('users') WHERE name='widget_id'",
        )
        .get()
    )
      db.exec(`
      CREATE TABLE widgets(id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,title TEXT NOT NULL,greeting TEXT NOT NULL,colour TEXT NOT NULL,language TEXT NOT NULL,
        examples TEXT NOT NULL,allowed_origins TEXT NOT NULL,daily_limit INTEGER NOT NULL DEFAULT 500,enabled INTEGER NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE widget_projects(widget_id INTEGER REFERENCES widgets ON DELETE CASCADE, project TEXT REFERENCES projects(slug),PRIMARY KEY(widget_id,project));
      CREATE TABLE widget_tags(widget_id INTEGER REFERENCES widgets ON DELETE CASCADE, tag TEXT REFERENCES tags(name),PRIMARY KEY(widget_id,tag));
      CREATE TABLE widget_articles(widget_id INTEGER REFERENCES widgets ON DELETE CASCADE, slug TEXT REFERENCES articles(slug),PRIMARY KEY(widget_id,slug));
      CREATE TABLE widget_exclusions(widget_id INTEGER REFERENCES widgets ON DELETE CASCADE, slug TEXT REFERENCES articles(slug),PRIMARY KEY(widget_id,slug));
      CREATE TABLE widget_usage(widget_id INTEGER REFERENCES widgets ON DELETE CASCADE, day TEXT,count INTEGER NOT NULL,PRIMARY KEY(widget_id,day));
      ALTER TABLE users ADD COLUMN widget_id INTEGER REFERENCES widgets ON DELETE CASCADE;
      ALTER TABLE users ADD COLUMN visitor_hash TEXT;
      CREATE UNIQUE INDEX visitor_identity ON users(visitor_hash);
      CREATE INDEX widget_visitors ON users(widget_id);`);
  }).immediate();
  return db;
}
