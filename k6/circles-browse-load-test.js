import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

// Custom metrics
const errorRate = new Rate('errors');
const circleBrowseDuration = new Trend('circle_browse_duration', true);
const pageCount = new Trend('circle_browse_pages', false);

// Configuration via environment variables with sensible defaults
const BASE_URL = __ENV.BASE_URL || 'https://staging.example.com';
const CIRCLES_ENDPOINT = `${BASE_URL}/api/v1/circles`;
const PAGE_LIMIT = __ENV.PAGE_LIMIT ? parseInt(__ENV.PAGE_LIMIT, 10) : 20;
const MAX_PAGES = __ENV.MAX_PAGES ? parseInt(__ENV.MAX_PAGES, 10) : 5;
const THINK_TIME = __ENV.THINK_TIME ? parseFloat(__ENV.THINK_TIME) : 0.5;

export const options = {
  scenarios: {
    circles_browse: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '1m', target: 50 },
        { duration: '2m', target: 100 },
        { duration: '2m', target: 200 },
        { duration: '5m', target: 200 },
        { duration: '1m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    // p95 < 300 ms for the circle browse endpoint
    http_req_duration: ['p(95)<300'],
    // Keep error rate low
    http_req_failed: ['rate<0.01'],
    errors: ['rate<0.01'],
    circle_browse_duration: ['p(95)<300'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
};

function buildUrl(cursor) {
  const params = [`limit=${PAGE_LIMIT}`];
  if (cursor) {
    params.push(`cursor=${encodeURIComponent(cursor)}`);
  }
  return `${CIRCLES_ENDPOINT}?${params.join('&')}`;
}

function parseBody(res) {
  try {
    return res.json();
  } catch (e) {
    return null;
  }
}

export default function () {
  let cursor = null;
  let pagesFetched = 0;

  for (let page = 0; page < MAX_PAGES; page++) {
    const url = buildUrl(cursor);
    const res = http.get(url, {
      tags: { name: 'GET /api/v1/circles' },
      headers: { Accept: 'application/json' },
    });

    circleBrowseDuration.add(res.timings.duration);

    const ok = check(res, {
      'status is 200': (r) => r.status === 200,
      'response is JSON': (r) => {
        const body = parseBody(r);
        return body !== null && typeof body === 'object';
      },
      'response has circles array': (r) => {
        const body = parseBody(r);
        if (!body) return false;
        if (Array.isArray(body)) return true;
        return Array.isArray(body.circles) || Array.isArray(body.data);
      },
    });

    errorRate.add(!ok);

    if (!ok) {
      break;
    }

    pagesFetched += 1;

    const body = parseBody(res);
    if (!body) {
      break;
    }

    // Support common cursor pagination response shapes
    const nextCursor =
      body.nextCursor ||
      body.next_cursor ||
      (body.pagination && (body.pagination.nextCursor || body.pagination.next_cursor)) ||
      (body.meta && (body.meta.nextCursor || body.meta.next_cursor)) ||
      null;

    if (!nextCursor) {
      break;
    }

    cursor = nextCursor;
    sleep(THINK_TIME);
  }

  pageCount.add(pagesFetched);
  sleep(THINK_TIME);
}

function formatNumber(value) {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return 'n/a';
  }
  return Number(value).toFixed(2);
}

export function handleSummary(data) {
  const metrics = data.metrics || {};
  const duration = metrics.http_req_duration ? metrics.http_req_duration.values : {};
  const failed = metrics.http_req_failed ? metrics.http_req_failed.values : {};
  const errors = metrics.errors ? metrics.errors.values : {};
  const requests = metrics.http_reqs ? metrics.http_reqs.values : {};
  const vus = metrics.vus_max ? metrics.vus_max.values : {};
  const pages = metrics.circle_browse_pages ? metrics.circle_browse_pages.values : {};

  const timestamp = new Date().toISOString();

  const summaryText = [
    '# Circle Browse Load Test Results',
    '',
    `- Timestamp: ${timestamp}`,
    `- Target: ${CIRCLES_ENDPOINT}`,
    `- Max VUs: ${vus.max !== undefined ? vus.max : 'n/a'}`,
    `- Total requests: ${requests.count !== undefined ? requests.count : 'n/a'}`,
    `- Request rate: ${formatNumber(requests.rate)} req/s`,
    '',
    '## Latency (ms)',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| avg | ${formatNumber(duration.avg)} |`,
    `| min | ${formatNumber(duration.min)} |`,
    `| med | ${formatNumber(duration.med)} |`,
    `| p(90) | ${formatNumber(duration['p(90)'])} |`,
    `| p(95) | ${formatNumber(duration['p(95)'])} |`,
    `| p(99) | ${formatNumber(duration['p(99)'])} |`,
    `| max | ${formatNumber(duration.max)} |`,
    '',
    '## Reliability',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| http_req_failed rate | ${formatNumber(failed.rate)} |`,
    `| errors rate | ${formatNumber(errors.rate)} |`,
    `| avg pages per iteration | ${formatNumber(pages.avg)} |`,
    '',
    '## Thresholds',
    '',
    '| Threshold | Passed |',
    '| --- | --- |',
    ...Object.entries(data.root_group ? data.root_group.checks || {} : {}).map(
      ([name, check]) => `| ${name} | ${check.passes > 0 && check.fails === 0 ? 'yes' : 'no'} |`
    ),
    '',
  ].join('\n');

  const jsonSummary = JSON.stringify(data, null, 2);

  return {
    stdout: summaryText,
    'k6/results/circles-browse-summary.json': jsonSummary,
    'k6/results/circles-browse-summary.md': summaryText,
  };
}