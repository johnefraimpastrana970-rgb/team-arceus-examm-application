/* ==========================================================================
   SUPABASE CONNECTION — shared by every portal that talks to the database.

   Fill in anonKey from Supabase Dashboard → Project Settings → API →
   "Project API keys" → anon / public.

   The anon (public) key is MEANT to be in browser code: it only lets the
   page call what Row Level Security and the granted functions allow.
   NEVER put the service_role key (or any secret) in this file or in any
   other file under this folder.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  ExamApp.supabaseConfig = Object.freeze({
    url: "https://pqmtkrteoelkwoodourq.supabase.co",
    anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBxbXRrcnRlb2Vsa3dvb2RvdXJxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2MDkxNjIsImV4cCI6MjExMjE4NTE2Mn0.yLuh4ZpIKX3fSki5MVFpnPaPuaerVrcIRgZnkSDaUzc",
  });
})(window.ExamApp);
