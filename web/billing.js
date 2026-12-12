// DeepSeek CNY price list, 2026-12-12. https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
// Store the amount at request time as integer hundredths of a micro-yuan. This
// also makes each entry in the price table exactly cents per million tokens.
const flash = [2, 100, 400];
const prices = new Map([
  ['deepseek-flash', flash], ['deepseek-v4-flash', flash], ['deepseek-v4-pro', [15, 450, 1350]]
]);
const holidays = {
  2026: [[101,103],[215,223],[404,406],[501,505],[619,621],[925,927],[1001,1007]],
  2027: [[101,103],[205,213],[403,405],[501,505],[609,609],[915,915],[1001,1007]]
};

export function peakAt(time) {
  const d = new Date(time + 8 * 3600000);
  const h = d.getUTCHours();
  const day = (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
  return d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && ((h >= 9 && h < 12) || (h >= 14 && h < 18))
    && !holidays[d.getUTCFullYear()]?.some(([start, end]) => start <= day && day <= end);
}

const count = n => Number.isSafeInteger(n) && n >= 0;

// prompt_tokens already includes cache hits. completion_tokens includes thinking.
export function bill(usage, model, time) {
  if (!usage) return {};
  const {completion_tokens: output, total_tokens: total, prompt_cache_miss_tokens: miss} = usage;
  const hit = usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens;
  const input = usage.prompt_tokens ?? (count(hit) && count(miss) ? hit + miss : undefined);
  if (!count(input) || !count(output)) return count(total) ? {total} : {};
  const result = {input, output, total: input + output};
  const thinking = usage.completion_tokens_details?.reasoning_tokens;
  if (count(thinking) && thinking <= output) result.thinking = thinking;
  if (count(hit) && hit <= input && (miss == null || hit + miss === input)) result.hit = hit;
  else if (hit == null && count(miss) && miss <= input) result.hit = input - miss;
  if (!input) result.hit = 0;
  const rates = prices.get(model);
  if (rates) {
    // Without cache details, label the conservative estimate in the UI.
    const cached = result.hit ?? 0;
    result.peak = peakAt(time);
    result.cost = (cached * rates[0] + (input - cached) * rates[1] + output * rates[2]) * (result.peak ? 2 : 1);
  }
  return result;
}

export function speechBill(text) {
  // https://api-docs.deepseek.com/zh-cn/guides/tts/ — ¥1.50 per 10,000 billable characters.
  let chars = 0;
  for (const c of text) chars += /\p{Script=Han}/u.test(c) ? 2 : 1;
  return {chars, cost: chars * 15000};
}

// Reserve an intentionally conservative allowance before a paid request.
export function requestAllowance(messages, model, maxOutput) {
  const input = new TextEncoder().encode(JSON.stringify(messages)).length + 96;
  return bill({prompt_tokens:input, completion_tokens:maxOutput, prompt_cache_hit_tokens:0},model,Date.now());
}

export function yuan(amount) {
  if (amount == null) return '—';
  if (amount > 0 && amount < 100) return '<¥0.000001';
  return '¥' + (amount / 1e8).toFixed(6).replace(/(\.\d\d)0+$|(\.\d*?[1-9])0+$/, '$1$2');
}

export function sumUsage(entries) {
  const s = {input: 0, output: 0, hit: 0, measuredInput: 0, thinking: 0, speech: 0, chars: 0,
    calls: 0, silent: 0, missing: 0, pending: 0, cacheUnknown: 0, unknownCost: 0, splitUnknown: 0, thinkingUnknown: 0};
  for (const row of entries) {
    if (row.state === 'pending') { s.pending++; continue; }
    if (row.kind === 'speech') {
      if (row.chars == null) { s.missing++; continue; }
      s.chars += row.chars;
      s.speech += row.cost;
    } else {
      s.calls++;
      if (row.state === 'silent') s.silent++;
      if (row.total == null) { s.missing++; continue; }
      s.total = (s.total ?? 0) + row.total;
      if (row.input == null) s.splitUnknown++;
      else {
        s.input += row.input;
        s.output += row.output;
        if (row.hit == null) s.cacheUnknown++;
        else { s.hit += row.hit; s.measuredInput += row.input; }
        if (row.thinking == null && row.thinkingOn) s.thinkingUnknown++;
        s.thinking += row.thinking ?? 0;
      }
    }
    if (row.cost == null) s.unknownCost++;
    else s.cost = (s.cost ?? 0) + row.cost;
  }
  return s;
}
