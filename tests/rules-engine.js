/* A small stand-in for the Firebase rules engine, so the real rules file can be tested without going online.
   It covers only what our rules use. Firebase itself has the last word when the rules are published. */
(function (root) {
  // Firebase rules can call text.matches(/pattern/). Plain JavaScript can't, so add it here.
  if (!String.prototype.matches) Object.defineProperty(String.prototype, "matches", { value: function (re) { return re.test(this); } });

  const split = (path) => String(path).split("/").filter(Boolean);
  const at = (tree, parts) => parts.reduce((n, k) => (n && typeof n === "object" && Object.hasOwn(n, k) ? n[k] : null), tree);

  // Copy of the tree with a value at a path. null removes it, and empty parents disappear, as in Firebase.
  function put(tree, parts, value) {
    if (!parts.length) return value;
    const copy = tree && typeof tree === "object" ? { ...tree } : {};
    const next = put(at(copy, [parts[0]]), parts.slice(1), value);
    if (next === null || next === undefined || (typeof next === "object" && !Object.keys(next).length)) delete copy[parts[0]];
    else copy[parts[0]] = next;
    return Object.keys(copy).length ? copy : null;
  }

  class Snap {
    constructor(tree, parts) { this.tree = tree; this.parts = parts; this.v = at(tree, parts); }
    val() { return this.v; }
    exists() { return this.v !== null; }
    child(path) { return new Snap(this.tree, this.parts.concat(split(path))); }
    parent() { if (!this.parts.length) throw new Error("no parent"); return new Snap(this.tree, this.parts.slice(0, -1)); }
    hasChildren(keys) {
      if (!this.v || typeof this.v !== "object") return false;
      return keys ? keys.every((k) => at(this.v, [k]) !== null) : Object.keys(this.v).length > 0;
    }
    isString() { return typeof this.v === "string"; }
    isNumber() { return typeof this.v === "number"; }
  }

  // An expression that fails counts as "no", as in Firebase.
  function run(expr, env) {
    if (typeof expr === "boolean") return expr;
    try { return new Function(...Object.keys(env), "return (" + expr + ")")(...Object.values(env)) === true; } catch (e) { return false; }
  }

  // Go one level down in the rules: an exact name first, then a $wildcard.
  function step(rule, key, vars) {
    if (!rule || typeof rule !== "object") return [null, vars];
    if (Object.hasOwn(rule, key)) return [rule[key], vars];
    const wild = Object.keys(rule).find((k) => k[0] === "$");
    return wild ? [rule[wild], { ...vars, [wild]: key }] : [null, vars];
  }

  const env = (db, after, auth, here, vars) => ({
    auth, now: Date.now(), root: new Snap(db, []), data: new Snap(db, here), ...(after === undefined ? {} : { newData: new Snap(after, here) }), ...vars
  });

  // .read and .write: a "yes" anywhere on the way down is enough.
  function allowed(kind, rules, db, auth, parts, after) {
    let rule = rules, vars = {};
    for (let i = 0; i <= parts.length; i++) {
      if (rule && rule[kind] !== undefined && run(rule[kind], env(db, after, auth, parts.slice(0, i), vars))) return true;
      if (i < parts.length) [rule, vars] = step(rule, parts[i], vars);
    }
    return false;
  }

  // .validate: everything that is written has to pass. Removed data is not checked.
  function valid(rules, db, auth, parts, after) {
    const ok = (rule, vars, here) => at(after, here) === null || !rule || rule[".validate"] === undefined || run(rule[".validate"], env(db, after, auth, here, vars));
    let rule = rules, vars = {};
    for (let i = 0; i < parts.length; i++) {
      if (!ok(rule, vars, parts.slice(0, i))) return false;
      [rule, vars] = step(rule, parts[i], vars);
    }
    return (function down(rule, vars, here) {
      if (!ok(rule, vars, here)) return false;
      const v = at(after, here);
      return !v || typeof v !== "object" || Object.keys(v).every((k) => down(...step(rule, k, vars), here.concat(k)));
    })(rule, vars, parts);
  }

  root.RulesEngine = {
    at: (tree, path) => at(tree, split(path)),
    read: (rules, db, auth, path) => allowed(".read", rules, db, auth, split(path)),
    // changes = { path: value }. All of them are saved together, or none. Returns the new database, or false if refused.
    write: function (rules, db, auth, changes) {
      const paths = Object.keys(changes);
      const after = paths.reduce((tree, p) => put(tree, split(p), changes[p]), db) || {};
      return paths.every((p) => allowed(".write", rules, db, auth, split(p), after) && valid(rules, db, auth, split(p), after)) ? after : false;
    }
  };
})(globalThis);
