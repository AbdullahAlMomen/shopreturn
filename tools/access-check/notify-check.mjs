// End-to-end check that Blocks notifications work for this project:
//   1. a customer session sends a notification to role `ops`
//      (configuration "shopreturn", the one the design spec relies on);
//   2. the ops inbox receives that exact message (matched by a unique marker);
//   3. the sending customer's inbox does NOT receive it;
//   4. the probe is marked read so it doesn't clutter the real ops inbox.
//
// Usage (from tools/access-check):
//   node --env-file=.env notify-check.mjs
// .env needs: SHOPRETURN_CUSTOMER_A_EMAIL, SHOPRETURN_CUSTOMER_A_PASSWORD, SHOPRETURN_OPS_EMAIL, SHOPRETURN_OPS_PASSWORD
// Optional:   BLOCKS_API_URL (defaults to client.mjs CONFIG.apiUrl)
import { CONFIG, signIn } from "./client.mjs";

if (process.env.BLOCKS_API_URL) CONFIG.apiUrl = process.env.BLOCKS_API_URL;

const need = ["SHOPRETURN_CUSTOMER_A_EMAIL", "SHOPRETURN_CUSTOMER_A_PASSWORD", "SHOPRETURN_OPS_EMAIL", "SHOPRETURN_OPS_PASSWORD"];
const missing = need.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(", ")}`);
  process.exit(2);
}

const marker = `notify-check-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const results = [];
const step = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

// Notifier failures often come back as HTTP 200 with isSuccess:false or a
// GraphQL-style errors field, so an un-thrown call is not proof of success.
function sendFailed(res) {
  if (!res || typeof res !== "object") return "empty response";
  if (res.isSuccess === false) return `isSuccess:false ${JSON.stringify(res.errors ?? res)}`;
  if (Array.isArray(res.errors) && res.errors.length) return JSON.stringify(res.errors);
  if (res.errors && typeof res.errors === "object" && Object.keys(res.errors).length) return JSON.stringify(res.errors);
  return null;
}

const payloadOf = (n) => {
  const p = n.denormalizedPayload;
  if (typeof p === "string") { try { return JSON.parse(p); } catch { return { raw: p }; } }
  return p ?? {};
};
const findProbe = (inbox) => (inbox?.notifications ?? []).find((n) => payloadOf(n).marker === marker || JSON.stringify(n).includes(marker));

console.log(`API ${CONFIG.apiUrl}  tenant ${CONFIG.xBlocksKey}  marker ${marker}\n`);

const customer = await signIn(process.env.SHOPRETURN_CUSTOMER_A_EMAIL, process.env.SHOPRETURN_CUSTOMER_A_PASSWORD);
const ops = await signIn(process.env.SHOPRETURN_OPS_EMAIL, process.env.SHOPRETURN_OPS_PASSWORD);
step("sign in customer + ops", true);

// Inbox reads are zero-indexed: page 0 is the first page.
// 401/403 here means the role lacks blocks-logic::notifier::read (enforced since Nov 2026).
const why = (e) => `HTTP ${e?.status ?? "?"} ${e?.statusText ?? e?.message ?? e}${e?.status === 401 || e?.status === 403 ? " (role lacks the blocks-logic::notifier::* permission)" : ""}`;
const readInbox = async (s) => { try { return await s.blocks.notifier.getNotifications({ page: 0, pageSize: 20, sortBy: "createdTime", sortDescending: true }); } catch (e) { return { error: why(e) }; } };
const before = await readInbox(ops);
step("ops inbox readable", Array.isArray(before?.notifications),
  before.error ?? `total=${before?.totalNotificationsCount} unread=${before?.unReadNotificationsCount}`);

let sendRes, sendErr;
try {
  sendRes = await customer.blocks.notifier.notify({
    configurationName: "shopreturn",
    connectionId: "",
    responseKey: "shopreturn",
    responseValue: "NOTIFY_CHECK",
    roles: ["ops"],
    denormalizedPayload: JSON.stringify({ kind: "NOTIFY_CHECK", marker, sentAt: new Date().toISOString() }),
    saveDenormalizedPayloadAsAnObject: true
  });
} catch (e) { sendErr = e; }
const failure = sendErr ? why(sendErr) : sendFailed(sendRes);
step("customer -> role ops notify accepted", !failure, failure ?? JSON.stringify(sendRes));

let probe;
if (!failure) {
  for (let i = 0; i < 15 && !probe; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const inbox = await readInbox(ops);
    probe = findProbe(inbox);
  }
}
step("ops inbox received the probe", Boolean(probe),
  probe ? `id=${probe.id} createdTime=${probe.createdTime} isRead=${probe.isRead}` : "not found within 30s (page 0, newest first)");

const custInbox = await readInbox(customer);
step("sender (customer) did not receive it", !custInbox.error && !findProbe(custInbox), custInbox.error ?? "");

if (probe?.id) {
  const mr = await ops.blocks.notifier.markNotificationAsRead({ id: probe.id }).catch((e) => ({ isSuccess: false, errors: why(e) }));
  const mrFail = sendFailed(mr);
  step("mark probe read (cleanup)", !mrFail, mrFail ?? "");
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${failed ? `${failed} check(s) FAILED` : "Notifications working end to end."}`);
process.exit(failed ? 1 : 0);
