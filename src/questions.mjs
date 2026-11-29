// The question API partner apps use (for example a Colabs server with Codegrill as a problem
// source): search the catalog and fetch one question with its reference solutions. It answers
// Colabs' problem-source contract: questions carry `id` (the slug) and `number`, solutions carry
// `codeUrl` (the raw file). Pure functions over the merged catalog, shared by the server route
// and the tests.

export const QUESTION_PLATFORMS = ['leetcode', 'codeforces', 'hackerrank'];
export const QUESTION_DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const MAX_LIMIT = 50;

const titleOf = (p, locale = 'en') => p?.translations?.[locale]?.title || p?.translations?.en?.title || p?.slug || '';

function topicLabel(categories, id, locale = 'en') {
  const c = (categories || []).find((x) => x.id === id);
  return c?.labels?.[locale] || c?.labels?.en || id || '';
}

// A GitHub blob link to the raw file, for apps that show the code itself.
export function githubRawUrl(blobUrl) {
  try {
    const u = new URL(blobUrl);
    if (u.protocol !== 'https:') return null;
    if (u.hostname === 'raw.githubusercontent.com') return u.href;
    if (u.hostname !== 'github.com') return null;
    const [owner, repo, kind, ref, ...rest] = u.pathname.split('/').filter(Boolean);
    if (!owner || !repo || kind !== 'blob' || !ref || !rest.length) return null;
    return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${rest.join('/')}`;
  } catch {
    return null;
  }
}

export function questionPageUrl(appUrl, slug) {
  return `${String(appUrl || '').replace(/\/+$/, '')}/problems?${new URLSearchParams({ problem: slug })}`;
}

export function questionSummary(p, categories, { locale = 'en', appUrl = '' } = {}) {
  return {
    id: p.slug,
    number: String(p.display_id || (p.leetcode_id != null ? `#${p.leetcode_id}` : '')),
    title: titleOf(p, locale),
    difficulty: p.difficulty || null,
    platform: p.platform || 'leetcode',
    topic: p.category_id || null,
    topicLabel: topicLabel(categories, p.category_id, locale),
    lists: Array.isArray(p.neetcode_lists) ? p.neetcode_lists : [],
    problemUrl: p.problem_url || p.leetcode_url || null,
    hasSolutions: Object.keys(p.solutions || {}).length > 0,
    url: questionPageUrl(appUrl, p.slug),
  };
}

// q matches the title (any locale), slug or number; filters are exact. Newest-first isn't
// meaningful for a curated list, so the catalog's own order is kept.
export function searchQuestions(problems, categories, params = {}) {
  const locale = String(params.locale || 'en');
  const needle = String(params.q || '').trim().toLowerCase().slice(0, 80);
  const difficulty = QUESTION_DIFFICULTIES.find((d) => d.toLowerCase() === String(params.difficulty || '').toLowerCase()) || '';
  const platform = QUESTION_PLATFORMS.includes(String(params.platform || '').toLowerCase()) ? String(params.platform).toLowerCase() : '';
  const topic = String(params.topic || '').trim();
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.round(Number(params.limit) || 20)));
  const offset = Math.max(0, Math.round(Number(params.offset) || 0));
  const hits = problems.filter((p) => (
    (!difficulty || p.difficulty === difficulty) &&
    (!platform || (p.platform || 'leetcode') === platform) &&
    (!topic || p.category_id === topic) &&
    (!needle || [p.slug, String(p.leetcode_id ?? ''), String(p.display_id ?? ''), ...Object.values(p.translations || {}).map((t) => t?.title || '')]
      .some((s) => String(s).toLowerCase().includes(needle)))
  ));
  return {
    total: hits.length,
    offset,
    limit,
    questions: hits.slice(offset, offset + limit).map((p) => questionSummary(p, categories, { locale, appUrl: params.appUrl })),
  };
}

// One question with what an interviewer needs: approach, complexity and the reference solutions.
export function questionDetail(p, categories, { locale = 'en', appUrl = '', languages = {} } = {}) {
  const solutions = Object.entries(p.solutions || {}).flatMap(([language, url]) => {
    const codeUrl = githubRawUrl(url);
    return codeUrl ? [{ language, label: languages[language] || language, url, codeUrl }] : [];
  });
  const en = p.resources?.en || {};
  return {
    ...questionSummary(p, categories, { locale, appUrl }),
    approach: p.optimal_approach || null,
    timeComplexity: p.time_complexity || null,
    spaceComplexity: p.space_complexity || null,
    rating: p.rating ?? null,
    solutions,
    walkthroughs: (en.youtube || []).slice(0, 3).map((v) => ({ title: v.title, url: v.url, channel: v.channel || null })),
  };
}
