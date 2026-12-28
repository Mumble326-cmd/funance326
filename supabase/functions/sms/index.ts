// Receives one bank SMS (plain text body) from the phone and parks it in funance_sms.
// Auth: the x-funance-token header. Only its SHA-256 is stored, in funance_devices.
// It can only ADD waiting texts: it never reads or changes the ledger.
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
/* Two checks decide what is kept. Keep givesCode() the same as the one in index.html.
   1. isAlert(): it must read like a finished transaction. Anything else is ignored.
   2. givesCode(): it must not hand over a login or approval code. */
const ALERTS = [
  /\b(?:purchase|transaction)\s+at\s.+\shas\s+been\s+\w+/is,                    // authorised, cancelled, declined, reversed
  /\bcash\s+withdrawal\s+(?:of\s+)?(?:LKR|Rs\.?)\s*\d/i,
  /\bwithdrawal\s+at\s.+?\sfor\s+(?:LKR|Rs\.?|[A-Z]{3})\s*[\d,.]+\s+on\s+\d/is,            // cash machine, "Withdrawal at ..."
  /(?:LKR|Rs\.?)\s*[\d,.]+\s+(?:debited|credited)\s+(?:to|from)\s+Ac\s*No\b/i,          // HNB, money out or in
  /\bCRM\s+deposit\s+at\s+\d/i,
  /\bcredit\s+for\s+(?:LKR|Rs\.?)\s*\d/i,
  /(?:LKR|Rs\.?)\s*[\d,.]+\s+(?:has\s+been\s+|is\s+)?credited\s+to\b/i,
  /\d\s*LKR\s+at\s.+\son\s+\d{1,2}\/\d{1,2}\/\d{2,4}/is,
];
const isAlert = (t: string) => ALERTS.some((rx) => rx.test(t));
const CODE = /\bOTP\d*\b|one[\s-]?time|pass ?code|\bPIN\b|\bTAC\b|\b(?:verification|security|authentication|authori[sz]ation|login|confirmation|activation|approval|reset)\s+code|\bcode\b[^.\d]{0,20}\d{4,8}(?!\d)|(?<!\d)\d{4,8}\s[^.\d]{0,30}\bcode\b|\b(?:use|enter|type|key\s+in|input)\s+(?:the\s+number\s+)?[:"'#]?(?:\d{4,8}|\d{3}[\s-]\d{3})(?![\d-]|[.,]\d)(?!\s+(?:as|when|if)\b)|(?<![\d,.]|\b(?:call|dial|contact|on|ref|reference|no|LKR|Rs)[.:#\s]*)(?:\d{6}|\d{3}[\s-]\d{3})\s+to\s+(?:\w+\s+){0,2}(?:authori[sz]e|approve|confirm|verify|complete|proceed|log\s?in|sign\s?in)\b/i;
function givesCode(t: string) {
  // HNB ends every text with "*DO NOT SHARE ACCOUNT DETAILS /OTP* Hotline 011...". Also a warning.
  t = t.replace(/\bdo\s+not\s+share\s+account\s+details\s*\/\s*OTP\b/gi,' ');
  // "Never share your OTP" is a warning, not a code. Only cut when there is no number in it.
  t = t.replace(/[^.!\n\d]*\b(?:never|not|don['’]?t)\b[^.!\n\d]*\b(?:share|disclose|reveal|ask)\b[^.!\n\d]*(?=[.!\n]|$)/gi, " ");
  // In a finished transaction, a shop called "One Time Store" is just a name.
  t = t.replace(/\b(?:purchase|transaction)\s+at\s.+?\s(?=(?:for\s+[A-Z]{2,3}\b|on\s+your\b).*\shas\s+been\s)/is, " ");
  return CODE.test(t);
}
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
  if (!isAlert(text) || givesCode(text)) return say(200, "ignored"); // never stored or logged

  const { count, error: e2 } = await db.from("funance_sms").select("id", { count: "exact", head: true }).eq("user_id", dev.user_id);
  if (e2) return say(500, "count failed");
  if ((count ?? 0) >= MAX_WAITING) return say(429, "too many waiting");
  const { error: e3 } = await db.from("funance_sms").insert({ user_id: dev.user_id, text });
  return e3 ? say(500, "save failed") : say(200, "saved");
});
