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
        if (f.type === "gt") return row[f.col] > f.val;
        if (f.type === "gte") return row[f.col] >= f.val;
        if (f.type === "lt") return row[f.col] < f.val;
        if (f.type === "lte") return row[f.col] <= f.val;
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
          if (!row.id && tableName !== "quiz_keys" && tableName !== "notification_preferences" && tableName !== "parent_children" && tableName !== "live_class_links") {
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
        const conflictCols = conflictCol ? String(conflictCol).split(",").map((c) => c.trim()).filter(Boolean) : null;
        for (const item of items) {
          const row = clone(item);
          const pkCols = conflictCols || [
            tableName === "quiz_keys"
              ? "quiz_id"
              : tableName === "notification_preferences"
                ? "user_id"
                : tableName === "live_class_links"
                  ? "live_class_id"
                  : "id"
          ];
          const hasKeys = pkCols.every((c) => row[c] !== undefined && row[c] !== null && row[c] !== "");
          const idx = hasKeys ? list.findIndex((r) => pkCols.every((c) => r[c] === row[c])) : -1;
          if (idx >= 0) {
            if (!upsertOpts?.ignoreDuplicates) {
              list[idx] = {...list[idx], ...row};
              result.push(clone(list[idx]));
            }
          } else {
            if (!row.id && tableName !== "quiz_keys" && tableName !== "notification_preferences" && tableName !== "parent_children" && tableName !== "live_class_links") {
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
      gt(col, val) {
        filters.push({type: "gt", col, val});
        return builder;
      },
      gte(col, val) {
        filters.push({type: "gte", col, val});
        return builder;
      },
      lt(col, val) {
        filters.push({type: "lt", col, val});
        return builder;
      },
      lte(col, val) {
        filters.push({type: "lte", col, val});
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

  // Database-level row locks per fee_id simulating PostgreSQL SELECT ... FOR UPDATE
  const feeLocks = new Map();
  const withDbRowLock = (feeId, fn) => {
    const key = String(feeId || "__none__");
    const prev = feeLocks.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tail = next
      .catch(() => {})
      .finally(() => {
        if (feeLocks.get(key) === tail) feeLocks.delete(key);
      });
    feeLocks.set(key, tail);
    return next;
  };

  async function rpc(fnName, params = {}) {
    if (fnName === "settle_fee_payment") {
      const feeId = String(params.p_fee_id || "").trim();
      const paymentId = String(params.p_payment_id || "").trim();
      const amountPaise = Number(params.p_amount_paise);
      const currency = String(params.p_currency || "INR").toUpperCase();
      const status = String(params.p_status || "");

      if (!feeId || !paymentId) {
        return {data: {ok: false, http_status: 400, code: "invalid-argument", error: "Valid fee and payment identifiers are required."}, error: null};
      }
      if (currency !== "INR") {
        return {data: {ok: false, http_status: 400, code: "failed-precondition", error: "Unsupported payment currency."}, error: null};
      }
      if (!["captured", "recorded"].includes(status)) {
        return {data: {ok: false, http_status: 400, code: "failed-precondition", error: "Only captured or recorded payments can settle fees."}, error: null};
      }
      if (!Number.isInteger(amountPaise) || amountPaise < 100) {
        return {data: {ok: false, http_status: 400, code: "invalid-argument", error: "Payment amount must be at least Rs 1 (100 paise)."}, error: null};
      }

      return withDbRowLock(feeId, async () => {
        const feeList = ensureTable("fee_records");
        const payList = ensureTable("fee_payments");

        const fee = feeList.find((r) => r.id === feeId);
        // Yield across async boundary to ensure any missing lock would cause write-skew races
        await Promise.resolve();
        if (!fee) {
          return {data: {ok: false, http_status: 404, code: "not-found", error: "Fee record not found."}, error: null};
        }

        const sumNetPaid = payList
          .filter((p) => p.fee_id === fee.id && ["captured", "recorded"].includes(p.status))
          .reduce((acc, p) => acc + Math.max(0, Number(p.amount_paise || 0) - Number(p.refunded_paise || 0)), 0);

        const paidPaise = Math.min(Number(fee.amount_paise || 0), Math.max(Number(fee.paid_paise || 0), sumNetPaid));
        const outstandingPaise =
          fee.status === "paid" || fee.status === "refunded"
            ? 0
            : Math.max(0, Number(fee.amount_paise || 0) - paidPaise);

        const existingPay = payList.find((p) => p.id === paymentId);
        if (existingPay) {
          if (existingPay.fee_id !== fee.id) {
            return {data: {ok: false, http_status: 409, code: "already-exists", error: "Payment ID already belongs to a different fee record."}, error: null};
          }
          return {
            data: {
              ok: true,
              already_paid: true,
              payment_id: existingPay.id,
              receipt_number: existingPay.receipt_number,
              student_uid: fee.student_uid,
              title: fee.title,
              amount_paise: existingPay.amount_paise,
              paid_paise: paidPaise,
              remaining_paise: outstandingPaise,
              fee_status: fee.status
            },
            error: null
          };
        }

        if (fee.status === "paid" || fee.status === "refunded" || outstandingPaise <= 0) {
          return {data: {ok: false, http_status: 409, code: "already-exists", error: "This fee record is already settled."}, error: null};
        }

        if (amountPaise > outstandingPaise) {
          return {
            data: {
              ok: false,
              http_status: 409,
              code: "failed-precondition",
              error: `Captured amount (Rs ${amountPaise / 100}) exceeds remaining balance (Rs ${outstandingPaise / 100}).`
            },
            error: null
          };
        }

        const newPaidPaise = paidPaise + amountPaise;
        const remainingPaise = Math.max(0, Number(fee.amount_paise || 0) - newPaidPaise);
        const nextStatus = remainingPaise === 0 ? "paid" : "partially_paid";
        const paidAt = params.p_paid_at || new Date().toISOString();

        await Promise.resolve();

        payList.push({
          id: paymentId,
          fee_id: fee.id,
          student_uid: fee.student_uid,
          student_name: fee.student_name || "",
          class_id: fee.class_id || null,
          title: fee.title || "",
          amount_paise: amountPaise,
          currency,
          method: params.p_method,
          reference: params.p_reference || null,
          razorpay_order_id: params.p_razorpay_order_id || null,
          razorpay_payment_id: params.p_razorpay_payment_id || null,
          receipt_number: params.p_receipt_number,
          status,
          refund_status: null,
          refunded_paise: 0,
          source: params.p_source || null,
          recorded_by: params.p_recorded_by || null,
          paid_date: params.p_paid_date,
          paid_at: paidAt,
          created_at: new Date().toISOString()
        });

        fee.status = nextStatus;
        fee.paid_paise = newPaidPaise;
        if (params.p_razorpay_order_id) fee.razorpay_order_id = params.p_razorpay_order_id;
        fee.payment_id = paymentId;
        fee.payment_method = params.p_method;
        fee.receipt_number = params.p_receipt_number;
        fee.paid_date = params.p_paid_date;
        fee.paid_at = paidAt;

        return {
          data: {
            ok: true,
            already_paid: false,
            payment_id: paymentId,
            receipt_number: params.p_receipt_number,
            student_uid: fee.student_uid,
            title: fee.title,
            amount_paise: amountPaise,
            paid_paise: newPaidPaise,
            remaining_paise: remainingPaise,
            fee_status: nextStatus
          },
          error: null
        };
      });
    }

    if (fnName === "apply_fee_refund") {
      const refundId = String(params.p_refund_id || "").trim();
      const paymentId = String(params.p_payment_id || "").trim();
      if (!refundId || !paymentId) {
        return {data: {ok: false, http_status: 400, code: "invalid-argument", error: "Missing refund identifiers."}, error: null};
      }
      const payList = ensureTable("fee_payments");
      const feeList = ensureTable("fee_records");
      const refList = ensureTable("fee_refunds");
      const initialPay = payList.find((p) => p.id === paymentId);
      if (!initialPay) {
        return {data: {ok: false, http_status: 404, code: "not-found", error: "Payment not found."}, error: null};
      }

      return withDbRowLock(initialPay.fee_id || paymentId, async () => {
        const pay = payList.find((p) => p.id === paymentId);
        const fee = pay.fee_id ? feeList.find((f) => f.id === pay.fee_id) : null;
        let curRef = refList.find((r) => r.id === refundId);
        await Promise.resolve();

        if (curRef && curRef.applied_to_totals) {
          return {
            data: {
              ok: true,
              refund_status: "processed",
              already_processed: true,
              refund_amount_paise: curRef.amount_paise,
              student_uid: pay.student_uid,
              title: pay.title
            },
            error: null
          };
        }

        const refundAmt = Number(params.p_amount_paise || 0) || Number(pay.amount_paise);
        if (refundAmt <= 0) {
          return {data: {ok: false, http_status: 400, code: "invalid-argument", error: "Refund amount must be positive."}, error: null};
        }

        const newPayRef = Math.min(Number(pay.amount_paise), Number(pay.refunded_paise || 0) + refundAmt);
        const payRefStatus = newPayRef >= Number(pay.amount_paise) ? "full" : "partial";
        const nowIso = params.p_processed_at || new Date().toISOString();

        if (curRef) {
          Object.assign(curRef, {amount_paise: refundAmt, status: "processed", applied_to_totals: true, processed_at: nowIso});
        } else {
          refList.push({
            id: refundId,
            payment_id: pay.id,
            fee_id: pay.fee_id,
            student_uid: pay.student_uid,
            student_name: pay.student_name,
            class_id: pay.class_id,
            amount_paise: refundAmt,
            status: "processed",
            applied_to_totals: true,
            processed_at: nowIso,
            created_at: nowIso
          });
        }

        pay.refunded_paise = newPayRef;
        pay.refund_status = payRefStatus;
        pay.latest_refund_id = refundId;

        let netPaid = 0;
        let feeStatus = fee ? fee.status : null;
        if (fee) {
          netPaid = payList
            .filter((p) => p.fee_id === fee.id && ["captured", "recorded"].includes(p.status))
            .reduce((acc, p) => acc + Math.max(0, Number(p.amount_paise || 0) - Number(p.refunded_paise || 0)), 0);

          const totalFeeRef = Math.min(Number(fee.amount_paise || 0), Number(fee.refunded_paise || 0) + refundAmt);
          const feeRefStatus = netPaid === 0 && payRefStatus === "full" ? "full" : "partial";
          feeStatus =
            netPaid === 0 && payRefStatus === "full"
              ? "refunded"
              : netPaid > 0 && netPaid < Number(fee.amount_paise || 0)
                ? "partially_paid"
                : netPaid >= Number(fee.amount_paise || 0)
                  ? "paid"
                  : fee.status;

          fee.paid_paise = netPaid;
          fee.refunded_paise = totalFeeRef;
          fee.refund_status = feeRefStatus;
          fee.status = feeStatus;
        }

        return {
          data: {
            ok: true,
            refund_status: "processed",
            already_processed: false,
            refund_amount_paise: refundAmt,
            student_uid: pay.student_uid,
            title: pay.title,
            paid_paise: netPaid,
            fee_status: feeStatus
          },
          error: null
        };
      });
    }

    return {data: null, error: {code: "42883", message: `Unknown RPC: ${fnName}`}};
  }

  return {
    tables,
    rpc,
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
