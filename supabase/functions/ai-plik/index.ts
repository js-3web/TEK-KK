// Funkcja serwerowa „ai-plik": pozwala Claude'owi pobrać albo dodać JEDEN plik.
// Działa tylko z jednorazową przepustką ważną 10 minut. Przepustkę tworzy
// private.ai_grant(...), do której dostęp ma wyłącznie właściciel bazy
// (czyli Ty i Claude przez łącznik Supabase), a nie użytkownicy aplikacji.
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (req) => {
  const token = new URL(req.url).searchParams.get("przepustka") ?? "";
  const mode = req.method === "PUT" ? "write" : "read";
  if (!token || !["GET", "PUT"].includes(req.method)) return new Response("Brak przepustki", { status: 400 });
  const { data: path } = await db.rpc("srv_use_token", { p_token: token, p_mode: mode });
  if (!path) return new Response("Przepustka nieważna lub użyta", { status: 403 });

  if (mode === "read") {
    const { data, error } = await db.storage.from("tek-kk").download(path);
    if (error) return new Response("Nie ma takiego pliku", { status: 404 });
    return new Response(data, { headers: { "Content-Type": data.type || "application/octet-stream" } });
  }
  const { error } = await db.storage.from("tek-kk").upload(path, await req.arrayBuffer(), {
    contentType: req.headers.get("Content-Type") ?? "application/octet-stream",
  });
  return error ? new Response(error.message, { status: 400 }) : new Response(path);
});
