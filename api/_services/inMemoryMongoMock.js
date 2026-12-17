/**
 * Isolated In-Memory MongoDB Collection & Database Mock for Automated QA.
 * Guarantees zero mutations against production `ummo_ecommerce` during tests,
 * while faithfully implementing `findOne`, `find().sort().limit().toArray()`,
 * `updateOne` (with `$set`, `$setOnInsert`, `$inc`, `$push`, `upsert`, `$or`),
 * `insertOne`, `insertMany`, `deleteOne`, `deleteMany`, `countDocuments`,
 * `indexes`, `createIndex`, `listCollections`, and `command({ ping: 1 })`.
 */

function matchesFilter(doc, filter = {}) {
  if (!filter || typeof filter !== "object") return true;
  if (Array.isArray(filter.$or)) {
    if (!filter.$or.some((sub) => matchesFilter(doc, sub))) return false;
  }
  if (Array.isArray(filter.$and)) {
    if (!filter.$and.every((sub) => matchesFilter(doc, sub))) return false;
  }
  for (const [key, expected] of Object.entries(filter)) {
    if (key.startsWith("$")) continue;
    const actual = key.includes(".")
      ? key.split(".").reduce((acc, part) => (acc ? acc[part] : undefined), doc)
      : doc?.[key];
    if (expected && typeof expected === "object" && !Array.isArray(expected)) {
      if ("$exists" in expected) {
        const exists = actual !== undefined;
        if (exists !== Boolean(expected.$exists)) return false;
        continue;
      }
      if ("$in" in expected && Array.isArray(expected.$in)) {
        if (!expected.$in.includes(actual)) return false;
        continue;
      }
      if ("$lte" in expected && !(actual <= expected.$lte)) return false;
      if ("$gte" in expected && !(actual >= expected.$gte)) return false;
      if ("$lt" in expected && !(actual < expected.$lt)) return false;
      if ("$gt" in expected && !(actual > expected.$gt)) return false;
      if ("$ne" in expected && actual === expected.$ne) return false;
      continue;
    }
    if (actual !== expected) return false;
  }
  return true;
}

function setNestedValue(target, dottedKey, value) {
  if (!dottedKey.includes(".")) {
    target[dottedKey] = value;
    return;
  }
  const parts = dottedKey.split(".");
  let cursor = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const p = parts[i];
    if (!cursor[p] || typeof cursor[p] !== "object") {
      cursor[p] = {};
    }
    cursor = cursor[p];
  }
  cursor[parts[parts.length - 1]] = value;
}

function cloneDoc(doc) {
  return JSON.parse(JSON.stringify(doc));
}

export function createInMemoryMongoMock(seedCollections = {}, options = {}) {
  const databaseName = String(options.databaseName || "ummo_ecommerce");
  const customRoles = Array.isArray(options.roles)
    ? options.roles
    : [{ role: "readWrite", db: databaseName }];
  const customPrivileges = Array.isArray(options.privileges)
    ? options.privileges
    : [];
  const collections = new Map();
  const collectionIndexes = new Map();

  function getNestedVal(doc, dottedKey) {
    if (!doc || typeof doc !== "object") return undefined;
    if (!dottedKey.includes(".")) return doc[dottedKey];
    return dottedKey
      .split(".")
      .reduce((acc, part) => (acc ? acc[part] : undefined), doc);
  }

  function assertUniqueIndexes(colName, candidateDoc, ignoreIndex = -1) {
    const docs = ensureCol(colName);
    const idxs = collectionIndexes.get(colName) || [];
    for (const spec of idxs) {
      if (!spec.unique || !spec.key) continue;
      const keys = Object.keys(spec.key);
      const vals = keys.map((k) => getNestedVal(candidateDoc, k));
      if (
        spec.sparse &&
        vals.some((v) => v === undefined || v === null || v === "")
      ) {
        continue;
      }
      for (let i = 0; i < docs.length; i += 1) {
        if (i === ignoreIndex) continue;
        const other = docs[i];
        const allMatch = keys.every(
          (k, kIdx) => getNestedVal(other, k) === vals[kIdx]
        );
        if (allMatch) {
          const dupErr = new Error(
            `E11000 duplicate key error collection: ${databaseName}.${colName} index: ${spec.name}`
          );
          dupErr.name = "MongoServerError";
          dupErr.code = 11000;
          dupErr.codeName = "DuplicateKey";
          throw dupErr;
        }
      }
    }
  }

  for (const [colName, docs] of Object.entries(seedCollections)) {
    collections.set(
      colName,
      Array.isArray(docs) ? docs.map((d) => cloneDoc(d)) : []
    );
  }

  function ensureCol(name) {
    if (!collections.has(name)) {
      collections.set(name, []);
    }
    if (!collectionIndexes.has(name)) {
      collectionIndexes.set(name, [{ name: "_id_", key: { _id: 1 }, unique: false }]);
    }
    return collections.get(name);
  }

  function getCollectionApi(name) {
    return {
      async findOne(filter = {}) {
        const docs = ensureCol(name);
        const found = docs.find((d) => matchesFilter(d, filter));
        return found ? cloneDoc(found) : null;
      },
      find(filter = {}) {
        let results = ensureCol(name)
          .filter((d) => matchesFilter(d, filter))
          .map(cloneDoc);
        const cursor = {
          sort(sortSpec = {}) {
            const entries = Object.entries(sortSpec);
            if (entries.length > 0) {
              results.sort((a, b) => {
                for (const [k, dir] of entries) {
                  const av = a?.[k] ?? "";
                  const bv = b?.[k] ?? "";
                  if (av < bv) return dir < 0 ? 1 : -1;
                  if (av > bv) return dir < 0 ? -1 : 1;
                }
                return 0;
              });
            }
            return cursor;
          },
          limit(n) {
            if (Number.isFinite(n) && n >= 0) {
              results = results.slice(0, n);
            }
            return cursor;
          },
          async toArray() {
            return results;
          },
        };
        return cursor;
      },
      async countDocuments(filter = {}) {
        return ensureCol(name).filter((d) => matchesFilter(d, filter)).length;
      },
      async insertOne(doc) {
        const docs = ensureCol(name);
        const copy = cloneDoc(doc);
        if (copy._id === undefined) {
          copy._id = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
        }
        assertUniqueIndexes(name, copy, -1);
        docs.push(copy);
        return { acknowledged: true, insertedId: copy._id };
      },
      async insertMany(list = []) {
        const docs = ensureCol(name);
        const ids = [];
        for (const item of list) {
          const copy = cloneDoc(item);
          if (copy._id === undefined) {
            copy._id = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
          }
          assertUniqueIndexes(name, copy, -1);
          docs.push(copy);
          ids.push(copy._id);
        }
        return { acknowledged: true, insertedCount: ids.length, insertedIds: ids };
      },
      async updateOne(filter = {}, update = {}, options = {}) {
        const docs = ensureCol(name);
        const idx = docs.findIndex((d) => matchesFilter(d, filter));
        if (idx === -1) {
          if (!options?.upsert) {
            return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
          }
          const baseDoc = {};
          for (const [k, v] of Object.entries(filter)) {
            if (!k.startsWith("$") && (typeof v !== "object" || v === null)) {
              setNestedValue(baseDoc, k, v);
            }
          }
          if (update.$setOnInsert && typeof update.$setOnInsert === "object") {
            for (const [k, v] of Object.entries(update.$setOnInsert)) {
              setNestedValue(baseDoc, k, cloneDoc(v));
            }
          }
          if (update.$set && typeof update.$set === "object") {
            for (const [k, v] of Object.entries(update.$set)) {
              setNestedValue(baseDoc, k, cloneDoc(v));
            }
          }
          if (update.$inc && typeof update.$inc === "object") {
            for (const [k, v] of Object.entries(update.$inc)) {
              setNestedValue(baseDoc, k, Number(baseDoc[k] || 0) + Number(v || 0));
            }
          }
          if (baseDoc._id === undefined) {
            baseDoc._id = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
          }
          assertUniqueIndexes(name, baseDoc, -1);
          docs.push(baseDoc);
          return {
            acknowledged: true,
            matchedCount: 0,
            modifiedCount: 0,
            upsertedCount: 1,
            upsertedId: baseDoc._id,
          };
        }

        const existing = cloneDoc(docs[idx]);
        if (update.$set && typeof update.$set === "object") {
          for (const [k, v] of Object.entries(update.$set)) {
            setNestedValue(existing, k, cloneDoc(v));
          }
        }
        if (update.$inc && typeof update.$inc === "object") {
          for (const [k, v] of Object.entries(update.$inc)) {
            setNestedValue(existing, k, Number(existing[k] || 0) + Number(v || 0));
          }
        }
        if (update.$push && typeof update.$push === "object") {
          for (const [k, v] of Object.entries(update.$push)) {
            const arr = Array.isArray(existing[k]) ? existing[k] : [];
            arr.push(cloneDoc(v));
            existing[k] = arr;
          }
        }
        assertUniqueIndexes(name, existing, idx);
        docs[idx] = existing;
        return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
      },
      async replaceOne(filter = {}, replacement = {}, options = {}) {
        const docs = ensureCol(name);
        const idx = docs.findIndex((d) => matchesFilter(d, filter));
        if (idx === -1) {
          if (!options?.upsert) {
            return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
          }
          const copy = cloneDoc(replacement);
          if (copy._id === undefined) {
            copy._id = filter._id ?? `mock_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
          }
          docs.push(copy);
          return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: copy._id };
        }
        const prevId = docs[idx]?._id;
        const copy = cloneDoc(replacement);
        if (copy._id === undefined && prevId !== undefined) {
          copy._id = prevId;
        }
        docs[idx] = copy;
        return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
      },
      async findOneAndUpdate(filter = {}, update = {}, options = {}) {
        const docs = ensureCol(name);
        const idx = docs.findIndex((d) => matchesFilter(d, filter));
        if (idx === -1) return null;
        const before = cloneDoc(docs[idx]);
        await this.updateOne(filter, update, options);
        return options?.returnDocument === "before" ? before : cloneDoc(docs[idx]);
      },
      async deleteOne(filter = {}) {
        const docs = ensureCol(name);
        const idx = docs.findIndex((d) => matchesFilter(d, filter));
        if (idx === -1) return { acknowledged: true, deletedCount: 0 };
        docs.splice(idx, 1);
        return { acknowledged: true, deletedCount: 1 };
      },
      async deleteMany(filter = {}) {
        const docs = ensureCol(name);
        const beforeLen = docs.length;
        const kept = docs.filter((d) => !matchesFilter(d, filter));
        collections.set(name, kept);
        return { acknowledged: true, deletedCount: beforeLen - kept.length };
      },
      async indexes() {
        ensureCol(name);
        return cloneDoc(collectionIndexes.get(name));
      },
      async createIndex(key, opts = {}) {
        const docs = ensureCol(name);
        const list = collectionIndexes.get(name);
        const idxName =
          opts.name ||
          Object.entries(key)
            .map(([k, v]) => `${k}_${v}`)
            .join("_");
        const spec = {
          name: idxName,
          key,
          unique: Boolean(opts.unique),
          sparse: Boolean(opts.sparse),
        };
        if (!list.some((i) => i.name === idxName)) {
          if (spec.unique) {
            for (let i = 0; i < docs.length; i += 1) {
              const keys = Object.keys(spec.key);
              const vals = keys.map((k) => getNestedVal(docs[i], k));
              if (
                spec.sparse &&
                vals.some((v) => v === undefined || v === null || v === "")
              ) {
                continue;
              }
              for (let j = i + 1; j < docs.length; j += 1) {
                if (keys.every((k, kIdx) => getNestedVal(docs[j], k) === vals[kIdx])) {
                  const dupErr = new Error(
                    `E11000 duplicate key error building index ${idxName}`
                  );
                  dupErr.name = "MongoServerError";
                  dupErr.code = 11000;
                  dupErr.codeName = "DuplicateKey";
                  throw dupErr;
                }
              }
            }
          }
          list.push(spec);
        }
        return idxName;
      },
    };
  }

  return {
    __isInMemoryMock: true,
    databaseName,
    client: {
      db(requestedDbName) {
        if (requestedDbName && requestedDbName !== databaseName) {
          const unauthErr = new Error(
            `not authorized on ${requestedDbName} to execute command`
          );
          unauthErr.name = "MongoServerError";
          unauthErr.code = 13;
          unauthErr.codeName = "Unauthorized";
          throw unauthErr;
        }
        return this;
      },
      startSession() {
        return {
          async withTransaction(fn) {
            return await fn();
          },
          async endSession() {},
        };
      },
    },
    collection(name) {
      return getCollectionApi(name);
    },
    listCollections() {
      return {
        async toArray() {
          return Array.from(collections.keys()).map((name) => ({ name }));
        },
      };
    },
    async command(cmd = {}) {
      if (cmd.ping) return { ok: 1 };
      if (cmd.buildInfo) return { ok: 1, version: "8.0.40-mock", modules: ["enterprise"] };
      if (cmd.connectionStatus) {
        if (options.failConnectionStatus) {
          throw new Error("connectionStatus disabled");
        }
        return {
          ok: 1,
          authInfo: {
            authenticatedUserRoles: cloneDoc(customRoles),
            authenticatedUserPrivileges: cloneDoc(customPrivileges),
          },
        };
      }
      return { ok: 1 };
    },
    dumpSnapshot() {
      const snap = {};
      for (const [k, docs] of collections.entries()) {
        snap[k] = cloneDoc(docs);
      }
      return snap;
    },
    restoreSnapshot(snap = {}) {
      collections.clear();
      for (const [k, docs] of Object.entries(snap)) {
        collections.set(k, cloneDoc(docs));
      }
    },
  };
}
