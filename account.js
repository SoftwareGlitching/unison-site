// UNISON website sign-in: a license key, checked against the owner's public signing key. (No password login:
// a password check on a public website can be guessed offline, so the owner signs in with an owner license key.)
// Shared storage with chat.html, so signing in on one page signs you in on the other.
const LICENSE_PUBLIC_KEY = "_Ii5P8755cqxcXjV8MpA_PZoUVRMGXvgwU5Klv_wbSo";
const NOBLE = new URL("vendor/noble-ed25519.js", import.meta.url).href;   // our own copy, only for very old browsers
const PREFIX = "UNISON-";

const store = {
  get(k, d) { try { const v = localStorage.getItem("unison_" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("unison_" + k, JSON.stringify(v)); } catch {} },
};

function unb64(t) {
  t = t.replace(/-/g, "+").replace(/_/g, "/");
  while (t.length % 4) t += "=";
  return Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
}

async function edVerify(pub, sig, msg) {
  let key = null;
  try { key = await crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]); } catch {}
  if (key) return crypto.subtle.verify({ name: "Ed25519" }, key, sig, msg);
  const ed = await import(NOBLE);
  return ed.verifyAsync(sig, msg, pub);
}

export async function checkKey(raw) {
  const key = String(raw || "").replace(/\s+/g, "");
  if (!key.startsWith(PREFIX) || key.split(".").length !== 2) throw new Error("That isn't a UNISON license key.");
  const [body, sig] = key.slice(PREFIX.length).split(".");
  let msg, sigBytes, data;
  try { msg = unb64(body); sigBytes = unb64(sig); data = JSON.parse(new TextDecoder().decode(msg)); }
  catch { throw new Error("The key is damaged — copy the whole key again."); }
  if (!(sigBytes.length === 64 && await edVerify(unb64(LICENSE_PUBLIC_KEY), sigBytes, msg))) throw new Error("This key isn't valid for UNISON.");
  if (data.exp && Date.now() / 1000 > data.exp) throw new Error(`This key expired on ${new Date(data.exp * 1000).toLocaleDateString()}.`);
  try {
    const r = await fetch("revoked.json", { cache: "no-store" });
    if (r.ok) { const j = await r.json(); const ids = Array.isArray(j) ? j : (j.revoked || []); if (ids.includes(data.id)) throw new Error("revoked"); }
  } catch (e) { if (e.message === "revoked") throw new Error("This key has been switched off by the owner."); }
  return { key, data };
}

/** Sign in with a license key. Throws with a readable message. */
export async function signIn(input) {
  const lic = await checkKey(String(input || "").trim());
  store.set("license", lic.key);
  return lic;
}

/** The signed-in account on this device, or null (an expired/invalid saved key signs you out). */
export async function current() {
  const saved = store.get("license", "");
  if (!saved) return null;
  try { return await checkKey(saved); } catch { store.set("license", ""); return null; }
}

export function signOut() { store.set("license", ""); try { localStorage.removeItem("unison_owner_pass"); } catch {} }

export function isDev(acc) { return !!acc && (["dev", "owner"].includes(acc.data.plan)); }
