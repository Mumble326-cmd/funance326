// Receives one bank SMS (plain text body) from the phone and parks it in funance_sms.
// Auth: the x-funance-token header. Only its SHA-256 is stored, in funance_devices.
// It can only ADD waiting texts: it never reads or changes the ledger.
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
const OTP = /\bOTP\d*\b|one[\s-]?time|pass ?code|\bPIN\b|\b(?:verification|security|authentication|authori[sz]ation|login|confirmation)\s+code/i;
const PAID = /purchase\s+at\s.+\shas\s+been\s+authori[sz]ed/is; // a real payment alert, whatever the shop is called
const MAX_WAITING = 300;
const say = (status: number, msg: string) => new Response(msg, { status, headers: { "Content-Type": "text/plain" } });

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return say(405, "POST only");
  const token = (req.headers.get("x-funance-token") || "").trim();
  if (!/^[0-9a-f]{64}$/.test(token)) return say(401, "bad token");
  const { data: dev, error: e1 } = await db.from("funance_devices").select("user_id").eq("token_hash", await sha256(token)).maybeSingle();
  if (e1) return say(500, "lookup failed");
  if (!dev) return say(401, "bad token");

  if (Number(req.headers.get("content-length") || 0) > 8000) return say(413, "too long");
  const text = (await req.text()).trim().slice(0, 1000);
  if (!text) return say(400, "empty");
  if (OTP.test(text) && !PAID.test(text)) return say(200, "ignored"); // codes are never stored or logged

  const { count, error: e2 } = await db.from("funance_sms").select("id", { count: "exact", head: true }).eq("user_id", dev.user_id);
  if (e2) return say(500, "count failed");
  if ((count ?? 0) >= MAX_WAITING) return say(429, "too many waiting");
  const { error: e3 } = await db.from("funance_sms").insert({ user_id: dev.user_id, text });
  return e3 ? say(500, "save failed") : say(200, "saved");
});
