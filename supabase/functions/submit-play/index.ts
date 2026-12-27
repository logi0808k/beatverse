// Supabase Edge Function: submit-play
// Thin authenticated wrapper invoking server-verified public.submit_play_record RPC

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: '로그인이 필요합니다.' }), {
        status: 401,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );

    const payload = await req.json();
    const { data, error } = await supabase.rpc('submit_play_record', {
      p_chart_id: String(payload.chartId),
      p_song_id: String(payload.songId),
      p_difficulty: String(payload.difficulty),
      p_key_count: Number(payload.keyCount),
      p_perfect: Number(payload.perfect),
      p_good: Number(payload.good),
      p_offbeat: Number(payload.offbeat),
      p_miss: Number(payload.miss),
      p_max_combo: Number(payload.maxCombo),
      p_duration_played_sec: Number(payload.durationPlayedSec),
      p_source: String(payload.source ?? 'manual'),
    });

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : '기록 저장 오류' }),
      { status: 500, headers: { ...CORS, 'Content-Type': 'application/json' } }
    );
  }
});
