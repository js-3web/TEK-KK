// Funkcja serwerowa „powiadom": wysyła powiadomienia na telefony i komputery.
// Droga wiadomości: baza → ta funkcja → usługa Google, Apple, Mozilli lub
// Microsoftu → urządzenie. Treść jest szyfrowana kluczem urządzenia, więc
// usługa pośrednicząca jej nie przeczyta.
// Wywołać ją może każdy, ale niczego tym nie zyska: treść i odbiorców bierze
// wyłącznie z kolejki w bazie, a każdy wpis z kolejki jest zdejmowany raz.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

interface Sub { id: string; endpoint: string; keys: { p256dh: string; auth: string } }
interface Note { title: string; body: string; room: string; path: string; subs: Sub[] }

// Para kluczy, którą serwer przedstawia się usługom powiadomień. Tworzy się
// sama przy pierwszym użyciu i zostaje w ukrytej części bazy.
let keys: { public: string; private: string } | null = null;
async function vapid() {
  if (keys) return keys;
  let { data } = await db.rpc("srv_vapid");
  if (!data) {
    const k = webpush.generateVAPIDKeys();
    ({ data } = await db.rpc("srv_vapid", { p_public: k.publicKey, p_private: k.privateKey }));
  }
  if (!data) throw new Error("Brak kluczy powiadomień");
  return (keys = data as { public: string; private: string });
}

async function send(notes: Note[]) {
  const k = await vapid();
  const gone = new Set<string>();
  let sent = 0;
  const errors: string[] = [];
  await Promise.all(notes.flatMap((n) => n.subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify({ title: n.title, body: n.body, room: n.room, path: n.path }), {
        vapidDetails: { subject: "https://js-3web.github.io/TEK-KK/", publicKey: k.public, privateKey: k.private },
        TTL: 86400, // telefon bez zasięgu dostanie powiadomienie, jeśli wróci w ciągu doby
        urgency: "high",
        topic: n.room.replaceAll("-", ""), // z jednej rozmowy czeka tylko najnowsze
        timeout: 10000,
      });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) gone.add(s.id); // urządzenie wyłączyło powiadomienia
      else errors.push(`${new URL(s.endpoint).host}: ${code ?? (e as Error).message}`);
    }
  })));
  if (gone.size) await db.from("push_subscriptions").delete().in("id", [...gone]);
  if (errors.length) console.error("Powiadomienia", errors);
  return { sent, gone: gone.size, errors };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Dozwolone tylko POST" }, 405);
  const body = await req.json().catch(() => ({})) as { action?: string };
  try {
    if (body.action === "klucz") return reply({ key: (await vapid()).public });
    if (body.action === "proba") { // przycisk „Wyślij próbne": tylko na urządzenia osoby, która go nacisnęła
      const { data: who } = await db.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, ""));
      if (!who?.user) return reply({ error: "Zaloguj się ponownie" }, 401);
      const { data } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", who.user.id);
      const subs = (data ?? []).map((s) => ({ id: s.id, endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }));
      return reply(await send([{ title: "TEK-KK", body: "Powiadomienia działają na tym urządzeniu.", room: who.user.id, path: "", subs }]));
    }
    const { data, error } = await db.rpc("srv_push_take");
    if (error) throw error;
    const { sent, gone, errors } = await send(data as Note[]);
    return reply({ sent, gone, errors: errors.length });
  } catch (e) {
    console.error(e);
    return reply({ error: "Nie udało się wysłać powiadomień" }, 500);
  }
});
