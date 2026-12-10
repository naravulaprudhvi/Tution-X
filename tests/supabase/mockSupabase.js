function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function createMemorySupabase(initialTables = {}, initialUsers = {}) {
  const tables = new Map();
  const ensureTable = (name) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name);
  };
  for (const [k, rows] of Object.entries(initialTables)) {
    tables.set(k, clone(rows));
  }

  const usersByToken = new Map();
  const usersById = new Map();
  for (const [token, u] of Object.entries(initialUsers)) {
    usersByToken.set(token, u);
    usersById.set(u.id, u);
  }

  let seq = 1;
  const genId = () => `10000000-0000-4000-a000-${String(seq++).padStart(12, "0")}`;

  function buildQuery(tableName) {
    const filters = [];
    const orderByList = [];
    let maxLimit = null;
    let operation = "select";
    let payload = null;
    let upsertOpts = {};
    let headOnly = false;

    const matchRow = (row) =>
      filters.every((f) => {
        if (f.type === "eq") return row[f.col] === f.val;
        if (f.type === "neq") return row[f.col] !== f.val;
        if (f.type === "in") return f.vals.includes(row[f.col]);
        return true;
      });

    const execute = async (singleMode = null) => {
      const list = ensureTable(tableName);

      if (operation === "select") {
        let rows = list.filter(matchRow).map(clone);
        if (orderByList.length) {
          rows.sort((a, b) => {
            for (const o of orderByList) {
              if (a[o.col] === b[o.col]) continue;
              const cmp = a[o.col] > b[o.col] ? 1 : -1;
              return o.ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        if (typeof maxLimit === "number") rows = rows.slice(0, maxLimit);
        if (singleMode === "maybeSingle") {
          return {data: rows[0] || null, error: null, count: rows.length};
        }
        if (singleMode === "single") {
          return rows[0] ? {data: rows[0], error: null} : {data: null, error: {message: "Row not found"}};
        }
        if (headOnly) {
          return {data: null, error: null, count: rows.length};
        }
        return {data: rows, error: null, count: rows.length};
      }

      if (operation === "insert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = [];
        for (const item of items) {
          const row = clone(item);
          if (!row.id && tableName !== "quiz_keys" && tableName !== "notification_preferences" && tableName !== "parent_children") {
            row.id = genId();
          }
          if (row.id && list.some((r) => r.id === row.id)) {
            return {data: null, error: {code: "23505", message: `Duplicate primary key on ${tableName}: ${row.id}`}};
          }
          if (tableName === "notifications" && row.event_key && list.some((r) => r.event_key === row.event_key)) {
            return {data: null, error: {code: "23505", message: `Duplicate event_key: ${row.event_key}`}};
          }
          if (!row.created_at) row.created_at = new Date().toISOString();
          list.push(row);
          inserted.push(clone(row));
        }
        return singleMode
          ? {data: inserted[0] || null, error: null}
          : {data: inserted, error: null};
      }

      if (operation === "upsert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const result = [];
        const conflictCol = upsertOpts?.onConflict;
        for (const item of items) {
          const row = clone(item);
          const pkCol = conflictCol || (tableName === "quiz_keys" ? "quiz_id" : tableName === "notification_preferences" ? "user_id" : "id");
          const idx = row[pkCol] ? list.findIndex((r) => r[pkCol] === row[pkCol]) : -1;
          if (idx >= 0) {
            if (!upsertOpts?.ignoreDuplicates) {
              list[idx] = {...list[idx], ...row};
              result.push(clone(list[idx]));
            }
          } else {
            if (!row.id && tableName !== "quiz_keys" && tableName !== "notification_preferences" && tableName !== "parent_children") {
              row.id = genId();
            }
            if (!row.created_at) row.created_at = new Date().toISOString();
            list.push(row);
            result.push(clone(row));
          }
        }
        return {data: result, error: null};
      }

      if (operation === "update") {
        const updated = [];
        for (let i = 0; i < list.length; i++) {
          if (matchRow(list[i])) {
            list[i] = {...list[i], ...clone(payload)};
            updated.push(clone(list[i]));
          }
        }
        return singleMode
          ? {data: updated[0] || null, error: null}
          : {data: updated, error: null};
      }

      if (operation === "delete") {
        const kept = [];
        const deleted = [];
        for (const r of list) {
          if (matchRow(r)) deleted.push(r);
          else kept.push(r);
        }
        tables.set(tableName, kept);
        return {data: deleted, error: null};
      }

      return {data: null, error: null};
    };

    const builder = {
      select(_cols = "*", opts = {}) {
        if (opts && opts.head) headOnly = true;
        return builder;
      },
      insert(rows) {
        operation = "insert";
        payload = rows;
        return builder;
      },
      upsert(rows, opts = {}) {
        operation = "upsert";
        payload = rows;
        upsertOpts = opts;
        return builder;
      },
      update(patch) {
        operation = "update";
        payload = patch;
        return builder;
      },
      delete() {
        operation = "delete";
        return builder;
      },
      eq(col, val) {
        filters.push({type: "eq", col, val});
        return builder;
      },
      neq(col, val) {
        filters.push({type: "neq", col, val});
        return builder;
      },
      in(col, vals) {
        filters.push({type: "in", col, vals: Array.isArray(vals) ? vals : []});
        return builder;
      },
      order(col, opts = {}) {
        orderByList.push({col, ascending: opts.ascending !== false});
        return builder;
      },
      limit(n) {
        maxLimit = n;
        return builder;
      },
      maybeSingle() {
        return execute("maybeSingle");
      },
      single() {
        return execute("single");
      },
      then(resolve, reject) {
        return execute(null).then(resolve, reject);
      }
    };

    return builder;
  }

  return {
    tables,
    from(tableName) {
      return buildQuery(tableName);
    },
    auth: {
      async getUser(token) {
        const u = usersByToken.get(token);
        if (!u) return {data: {user: null}, error: {message: "Invalid token"}};
        return {data: {user: clone(u)}, error: null};
      },
      admin: {
        async createUser({id, email, password, app_metadata = {}, user_metadata = {}}) {
          if (Array.from(usersById.values()).some((u) => u.email === email)) {
            return {data: null, error: {message: "already been registered"}};
          }
          const uid = id || genId();
          const u = {id: uid, email, password, app_metadata, user_metadata};
          usersById.set(uid, u);
          return {data: {user: clone(u)}, error: null};
        },
        async updateUserById(uid, patch) {
          const u = usersById.get(uid);
          if (!u) return {data: null, error: {message: "User not found"}};
          Object.assign(u, patch);
          return {data: {user: clone(u)}, error: null};
        },
        async deleteUser(uid) {
          usersById.delete(uid);
          return {data: {}, error: null};
        },
        async listUsers() {
          return {data: {users: Array.from(usersById.values()).map(clone)}, error: null};
        }
      }
    }
  };
}

module.exports = {createMemorySupabase};
