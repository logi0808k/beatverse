// Supabase Edge Function: analyze-audio-chart
// Deploy with: supabase functions deploy analyze-audio-chart
// Set secret:  supabase secrets set GEMINI_API_KEY=your_key

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS });
  }

  const apiKey = Deno.env.get('GEMINI_API_KEY');
  const model = Deno.env.get('GEMINI_MODEL') ?? 'gemini-helium';
  const thinkingLevel = (Deno.env.get('GEMINI_THINKING_LEVEL') ?? 'LOW').toUpperCase();

  if (!apiKey) {
    return new Response(
      JSON.stringify({
        error: 'Supabase Edge Function에 GEMINI_API_KEY secret이 설정되지 않았습니다.',
        code: 'GEMINI_NOT_CONFIGURED',
      }),
      { status: 503, headers: { ...CORS, 'Content-Type': 'application/json' } }
    );
  }

  try {
    const body = await req.json();
    if (!body?.rightsConfirmed || !body?.analysis) {
      return new Response(
        JSON.stringify({ error: '오디오 사용 권한 확인 및 분석 데이터가 필요합니다.' }),
        { status: 400, headers: { ...CORS, 'Content-Type': 'application/json' } }
      );
    }

    const prompt = `당신은 전문 리듬게임 채보 디자이너입니다. JSON으로만 응답하세요.
제목: ${body.title}, 아티스트: ${body.artist}, 키: ${body.keyCount}K, 난이도: ${body.difficulty}
BPM: ${body.analysis.estimatedBpm}, 길이: ${body.analysis.durationMs}ms
구간: ${JSON.stringify(body.analysis.sections ?? [])}
비트 샘플: ${JSON.stringify((body.analysis.beatTimesMs ?? []).slice(0, 220))}
온셋 샘플: ${JSON.stringify((body.analysis.onsets ?? []).slice(0, 240))}
난이도에 맞는 독립적인 채보를 { metadata, musicalAnalysis, notes } JSON 형식으로 생성하세요.`;

    const isHelium = model === 'gemini-helium' || model.startsWith('gemini-helium-') || model.startsWith('gemini-4-');
    const generationConfig: Record<string, unknown> = {
      responseMimeType: 'application/json',
      temperature: 0.65,
      maxOutputTokens: isHelium ? 24576 : 16384,
    };
    if (isHelium) {
      generationConfig.thinkingConfig = {
        thinkingLevel,
        includeThoughts: false,
      };
    }

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig,
        }),
      }
    );

    if (!res.ok) {
      const txt = await res.text();
      return new Response(
        JSON.stringify({ error: `Gemini API 오류 (${res.status}): ${txt.slice(0, 200)}` }),
        { status: 502, headers: { ...CORS, 'Content-Type': 'application/json' } }
      );
    }

    const data = await res.json();
    const parts = Array.isArray(data?.candidates?.[0]?.content?.parts)
      ? data.candidates[0].content.parts
      : [];
    const raw =
      parts.find((p: { thought?: boolean; text?: string }) => !p?.thought && typeof p?.text === 'string' && p.text.trim())
        ?.text ??
      parts[0]?.text ??
      '{}';
    const parsed = JSON.parse(raw);

    return new Response(
      JSON.stringify({
        provider: 'gemini',
        model,
        ...parsed,
        retried: false,
        warnings: [],
      }),
      { status: 200, headers: { ...CORS, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'AI 처리 오류' }),
      { status: 500, headers: { ...CORS, 'Content-Type': 'application/json' } }
    );
  }
});
