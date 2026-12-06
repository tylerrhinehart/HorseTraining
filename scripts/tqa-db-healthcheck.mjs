// Read-only TQA health check. Uses the existing public key and a synthetic row.
const projectUrl = 'https://jdoypblyvhrljqiadzgq.supabase.co';
const sentinel = 'tqa-ok-v1';

export async function checkDatabase(env = process.env, request = fetch) {
  const key = env.VITE_SUPABASE_ANON_KEY;
  if (env.VITE_SUPABASE_URL !== projectUrl || !key) {
    throw new Error('Configure the existing TQA public URL and anon-key environment values.');
  }
  const response = await request(
    `${projectUrl}/rest/v1/tqa_healthcheck_probe?select=probe&limit=1`,
    {
      method: 'GET',
      headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json', 'Cache-Control': 'no-cache' },
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (!response.ok) throw new Error(`TQA database probe failed (HTTP ${response.status}).`);
  let rows;
  try {
    rows = await response.json();
  } catch {
    throw new Error('TQA database probe returned invalid JSON.');
  }
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] ||
      Object.keys(rows[0]).length !== 1 || rows[0].probe !== sentinel) {
    throw new Error('TQA database probe did not return the expected synthetic row.');
  }
  return 'TQA database probe passed; read the synthetic row.';
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  try {
    console.log(await checkDatabase());
  } catch (error) {
    const message = error?.message;
    console.error(typeof message === 'string' && /^(TQA database probe|Configure the existing TQA)/.test(message)
      ? message
      : 'TQA database request failed (network, redirect or timeout).');
    process.exitCode = 1;
  }
}
