// Portable SQL dialect translation layer supporting SQLite, PostgreSQL, Microsoft SQL Server (MSSQL), and MySQL.
// Keeps application queries written once in standard ANSI SQL with `?` placeholders while translating
// DDL idempotency guards, type names, parameter markers, and pagination cleanly for each database engine.

export const SUPPORTED_DB_PROVIDERS = ['sqlite', 'postgres', 'mssql', 'mysql'];

/**
 * Replaces `?` parameter placeholders outside single-quoted SQL string literals.
 * Escaped single quotes (`''`) inside literals are preserved untouched.
 */
export function replacePlaceholders(sqlText, makeToken) {
  let out = '';
  let inSingle = false;
  let idx = 0;
  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i];
    if (ch === "'") {
      out += ch;
      if (inSingle && sqlText[i + 1] === "'") {
        out += "'";
        i++;
      } else {
        inSingle = !inSingle;
      }
      continue;
    }
    if (!inSingle && ch === '?') {
      out += makeToken(idx++);
      continue;
    }
    out += ch;
  }
  return out;
}

function mapMssqlColumnTypes(fragment) {
  // Replace VARCHAR(n) -> NVARCHAR(n) and standalone TEXT -> NVARCHAR(MAX) outside string literals.
  let out = '';
  let inSingle = false;
  let buf = '';
  const flush = () => {
    if (!buf) return;
    out += buf
      .replace(/\bVARCHAR\s*\(\s*(\d+)\s*\)/gi, 'NVARCHAR($1)')
      .replace(/\bTEXT\b/gi, 'NVARCHAR(MAX)');
    buf = '';
  };
  for (let i = 0; i < fragment.length; i++) {
    const ch = fragment[i];
    if (ch === "'") {
      if (!inSingle) {
        flush();
        inSingle = true;
        out += ch;
      } else if (fragment[i + 1] === "'") {
        out += "''";
        i++;
      } else {
        inSingle = false;
        out += ch;
      }
    } else if (inSingle) {
      out += ch;
    } else {
      buf += ch;
    }
  }
  flush();
  return out;
}

// SQL Server reserves RULE; preserve string literals while quoting the legacy
// payroll policy column in both schema and ordinary application statements.
function quoteMssqlRuleIdentifier(sql) {
  let out='',part='',quoted=false;
  const flush=()=>{out+=part.replace(/(?<![\w\[])rule(?![\w\]])/gi,'[rule]');part=''};
  for(let i=0;i<sql.length;i++){
    const ch=sql[i];
    if(ch==="'"){
      if(!quoted){flush();quoted=true;out+=ch}
      else if(sql[i+1]==="'"){out+="''";i++}
      else{quoted=false;out+=ch}
    }else if(quoted)out+=ch;else part+=ch;
  }
  flush();return out;
}

function translateMssqlDdl(sql) {
  const trimmed = sql.trim();

  // CREATE TABLE IF NOT EXISTS tbl (...)
  const createTable = trimmed.match(/^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([\s\S]+)\)$/i);
  if (createTable) {
    const [, table, body] = createTable;
    return `IF OBJECT_ID(N'dbo.${table}', N'U') IS NULL CREATE TABLE dbo.${table} (${mapMssqlColumnTypes(body)})`;
  }

  // CREATE [UNIQUE] INDEX IF NOT EXISTS idx ON tbl (cols)
  const createIndex = trimmed.match(/^CREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+ON\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]+)\)$/i);
  if (createIndex) {
    const [, uniquePart, indexName, table, cols] = createIndex;
    const uniqueSql = uniquePart ? 'UNIQUE ' : '';
    // On SQL Server, nullable unique indexes require a filtered WHERE clause to allow multiple NULLs.
    const colList = cols.split(',').map(c => c.trim());
    let filterClause = '';
    if (uniquePart && (indexName === 'sessions_public_id' || indexName === 'leave_ledger_one_reversal')) {
      const nullableCol = colList[colList.length - 1];
      filterClause = ` WHERE ${nullableCol} IS NOT NULL`;
    }
    return `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'${indexName}' AND object_id = OBJECT_ID(N'dbo.${table}')) CREATE ${uniqueSql}INDEX ${indexName} ON dbo.${table} (${cols})${filterClause}`;
  }

  // ALTER TABLE tbl ADD COLUMN col def
  const alterAdd = trimmed.match(/^ALTER\s+TABLE\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+ADD\s+COLUMN\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+([\s\S]+)$/i);
  if (alterAdd) {
    const [, table, col, def] = alterAdd;
    return `IF COL_LENGTH(N'dbo.${table}', N'${col}') IS NULL ALTER TABLE dbo.${table} ADD ${col} ${mapMssqlColumnTypes(def)}`;
  }

  return null;
}

function translateMssqlSubqueryLimits(sql) {
  // Walk outside single-quoted string literals and convert scalar subqueries
  // `(SELECT [DISTINCT] ... LIMIT N)` -> `(SELECT [DISTINCT] TOP (N) ...)`.
  let out = sql;
  for (let pass = 0; pass < 32; pass++) {
    let inSingle = false;
    let found = null;
    for (let i = 0; i < out.length; i++) {
      const ch = out[i];
      if (ch === "'") {
        if (inSingle && out[i + 1] === "'") { i++; continue; }
        inSingle = !inSingle;
        continue;
      }
      if (inSingle || (ch !== 'L' && ch !== 'l')) continue;
      const tail = out.slice(i);
      const m = tail.match(/^LIMIT\s+(@p\d+|\d+)\s*\)/i);
      if (!m) continue;
      // Ensure word boundary before LIMIT.
      if (i > 0 && /[\w$]/.test(out[i - 1])) continue;
      // Walk backward to the matching '(' of this subquery.
      let depth = 0, openIdx = -1, bInSingle = false;
      for (let j = i - 1; j >= 0; j--) {
        const c = out[j];
        if (c === "'") {
          if (bInSingle && j > 0 && out[j - 1] === "'") { j--; continue; }
          bInSingle = !bInSingle;
          continue;
        }
        if (bInSingle) continue;
        if (c === ')') depth++;
        else if (c === '(') {
          if (depth === 0) { openIdx = j; break; }
          depth--;
        }
      }
      if (openIdx === -1) continue;
      const innerHead = out.slice(openIdx + 1, i);
      const selMatch = innerHead.match(/^(\s*SELECT\s+(?:DISTINCT\s+)?)(?!TOP\s*\()/i);
      if (!selMatch) continue;
      found = { openIdx, selectEnd: openIdx + 1 + selMatch[1].length, limitStart: i, limitEnd: i + m[0].length - 1, limitVal: m[1] };
      break;
    }
    if (!found) break;
    const beforeLimit = out.slice(found.selectEnd, found.limitStart).trimEnd();
    out = out.slice(0, found.selectEnd) + `TOP (${found.limitVal}) ` + beforeLimit + out.slice(found.limitEnd);
  }
  return out;
}

function translateMssqlPagination(sql) {
  // Handle trailing `LIMIT <lim> OFFSET <off>` or `LIMIT <lim>` (literals or @pN named params).
  const limitOffsetRe = /\s+LIMIT\s+(@p\d+|\d+)\s+OFFSET\s+(@p\d+|\d+)\s*;?\s*$/i;
  const limitOnlyRe = /\s+LIMIT\s+(@p\d+|\d+)\s*;?\s*$/i;

  let m = sql.match(limitOffsetRe);
  if (m) {
    const [, lim, off] = m;
    const head = translateMssqlSubqueryLimits(sql.slice(0, m.index).trimEnd());
    const hasOrderBy = /\bORDER\s+BY\b/i.test(head);
    const orderClause = hasOrderBy ? '' : ' ORDER BY (SELECT NULL)';
    return `${head}${orderClause} OFFSET ${off} ROWS FETCH NEXT ${lim} ROWS ONLY`;
  }

  m = sql.match(limitOnlyRe);
  if (m) {
    const [, lim] = m;
    const head = translateMssqlSubqueryLimits(sql.slice(0, m.index).trimEnd());
    const hasOrderBy = /\bORDER\s+BY\b/i.test(head);
    if (hasOrderBy) {
      return `${head} OFFSET 0 ROWS FETCH NEXT ${lim} ROWS ONLY`;
    }
    return head.replace(/^(\s*SELECT\s+(?:DISTINCT\s+)?)/i, `$1TOP (${lim}) `);
  }

  return translateMssqlSubqueryLimits(sql);
}

export function translateSqlForProvider(provider, sqlText) {
  if (!SUPPORTED_DB_PROVIDERS.includes(provider)) {
    throw new Error(`Unsupported DB_PROVIDER "${provider}". Expected one of: ${SUPPORTED_DB_PROVIDERS.join(', ')}.`);
  }
  if (provider === 'sqlite' || provider === 'mysql') {
    return sqlText;
  }

  if (provider === 'postgres') {
    let translated = sqlText;
    // Make ALTER TABLE ADD COLUMN idempotent on Postgres as well.
    if (/^\s*ALTER\s+TABLE\s+[a-zA-Z_][a-zA-Z0-9_]*\s+ADD\s+COLUMN\s+(?!IF\s+NOT\s+EXISTS)/i.test(translated)) {
      translated = translated.replace(/^(\s*ALTER\s+TABLE\s+[a-zA-Z_][a-zA-Z0-9_]*\s+ADD\s+COLUMN\s+)/i, '$1IF NOT EXISTS ');
    }
    return replacePlaceholders(translated, idx => `$${idx + 1}`);
  }

  // Microsoft SQL Server (T-SQL)
  const ddl = translateMssqlDdl(sqlText);
  if (ddl) return quoteMssqlRuleIdentifier(ddl);

  let tsql = replacePlaceholders(sqlText, idx => `@p${idx}`);
  tsql = tsql.replace(/\bSUBSTR\s*\(/gi, 'SUBSTRING(');
  tsql = tsql.replace(/\bLENGTH\s*\(/gi, 'LEN(');
  tsql = translateMssqlPagination(tsql);
  return quoteMssqlRuleIdentifier(tsql);
}
