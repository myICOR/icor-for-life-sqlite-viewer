/* ------------------------------------------------- the starter content -- */

const DASHBOARD_README = `---
title: Dashboards
doc_type: note
status: active
tags:
  - sqlite
  - dashboards
---

# Dashboards

Each JSON file in this folder is one dashboard for the ICOR SQLite Viewer
plugin. Open them with the "ICOR SQLite Viewer: Open database dashboards"
command or the chart icon in the ribbon, or right-click this folder and
choose "New database dashboard".

The easiest way to make a dashboard is the builder: open the dashboards
view, press "New dashboard", and add widgets with the + tile. The builder
writes these same files; editing them by hand stays fine.

## The file format

\`\`\`json
{
  "id": "my-dashboard",
  "title": "My Dashboard",
  "database": "{{dataFolder}}/example.db",
  "globalTimeframe": { "preset": "90d" },
  "tiles": [
    {
      "title": "Rows per day",
      "sql": "SELECT day, COUNT(*) AS rows FROM things GROUP BY day ORDER BY day",
      "viz": "line",
      "x": "day",
      "y": "rows",
      "unit": "rows"
    },
    {
      "title": "Daily steps",
      "viz": "bar",
      "unit": "steps",
      "source": {
        "table": "health_metric",
        "metric": "qty",
        "agg": "sum",
        "filter": { "column": "metric_name", "value": "step_count" },
        "timeColumn": "local_date",
        "timeframe": "global"
      }
    }
  ]
}
\`\`\`

- \`id\`: lowercase letters, digits and hyphens. Also names the cache file.
  Renaming the title is safe; the id stays.
- \`database\`: the path of the database inside the vault. A widget's
  \`source\` may carry its own \`database\` instead.
- \`globalTimeframe\`: the range the header picker shows. A preset
  (\`7d\`, \`30d\`, \`90d\`, \`12m\`, \`all\`) or \`{"from":"YYYY-MM-DD","to":"YYYY-MM-DD"}\`.
- A tile is either an \`sql\` tile or a built widget with a \`source\`.
- \`viz\`: \`line\`, \`bar\`, \`stat\` (one big number) or \`table\`
  (table only for SQL tiles).
- SQL tiles: \`x\` and \`y\` are column names from the query; \`y\` may be
  a list for a multi-series chart. \`stack\` stacks a bar chart.
- Built widgets: \`table\`, \`metric\` (a number column), \`agg\` (sum,
  avg, min, max, count, latest), optional \`filter\` (narrow the rows to
  one value of a category column), optional \`series\` (one line or bar
  per value of a column), optional \`groupBy\` (defaults to the time
  column), \`timeColumn\`, and \`timeframe\` (\`"global"\` follows the
  header picker; a preset or a from/to range is fixed). The plugin
  generates the SQL itself.
- \`unit\`: shown next to values, for example "kg" or "steps".
- \`layout\`: the widget's place on the grid, \`{"x":0,"y":0,"w":2,"h":2}\`
  in square cells. The edit mode (pencil button on the dashboard) writes
  this when you drag and resize; a widget without one gets a sensible
  default.

Only read queries run: one statement, starting with SELECT, WITH, PRAGMA or
EXPLAIN. The plugin never writes to a database.

## Phones and tablets

When a dashboard renders on the desktop, its results are saved under the
cache folder and synced like any note. A device that cannot open the
database itself shows the cached results, with a line saying when they were
computed. Small databases render live everywhere.
`;

const STARTER_DASHBOARDS = [
  {
    file: 'health-overview.json',
    spec: {
      id: 'health-overview',
      title: 'Health Overview',
      database: 'mypka-health.db',
      tiles: [
        {
          title: 'Latest body weight',
          viz: 'stat',
          unit: 'kg',
          y: 'weight_kg',
          sql: "SELECT ROUND(qty, 1) AS weight_kg, local_date FROM health_metric WHERE metric_name = 'weight_body_mass' ORDER BY local_date DESC, recorded_at_utc DESC LIMIT 1",
        },
        {
          title: 'Daily steps, last 90 days',
          viz: 'bar',
          x: 'local_date',
          y: 'steps',
          unit: 'steps',
          sql: "SELECT local_date, CAST(SUM(qty) AS INTEGER) AS steps FROM health_metric WHERE metric_name = 'step_count' AND local_date >= date((SELECT MAX(local_date) FROM health_metric WHERE metric_name = 'step_count'), '-90 day') GROUP BY local_date ORDER BY local_date",
        },
        {
          title: 'Heart rate, last 90 days',
          viz: 'line',
          x: 'local_date',
          y: ['resting', 'average'],
          unit: 'bpm',
          sql: "SELECT h.local_date AS local_date, (SELECT ROUND(AVG(m.qty), 1) FROM health_metric m WHERE m.metric_name = 'resting_heart_rate' AND m.local_date = h.local_date) AS resting, ROUND(AVG(h.hr_avg), 1) AS average FROM health_heart_rate h WHERE h.local_date >= date((SELECT MAX(local_date) FROM health_heart_rate), '-90 day') GROUP BY h.local_date ORDER BY h.local_date",
        },
        {
          title: 'Sleep by stage, last 30 days',
          viz: 'bar',
          stack: true,
          x: 'local_date',
          y: ['deep', 'core', 'rem', 'awake'],
          unit: 'hours',
          sql: "SELECT local_date, ROUND(deep_hr, 2) AS deep, ROUND(core_hr, 2) AS core, ROUND(rem_hr, 2) AS rem, ROUND(awake_hr, 2) AS awake FROM health_sleep WHERE local_date >= date((SELECT MAX(local_date) FROM health_sleep), '-30 day') ORDER BY local_date",
        },
        {
          title: 'Workout minutes per week, last 12 weeks',
          viz: 'bar',
          x: 'week',
          y: 'minutes',
          unit: 'min',
          sql: "SELECT strftime('%Y-W%W', local_date) AS week, CAST(SUM(duration_sec) / 60 AS INTEGER) AS minutes FROM health_workout WHERE local_date >= date((SELECT MAX(local_date) FROM health_workout), '-84 day') GROUP BY week ORDER BY week",
        },
        {
          title: 'Workout energy per week, last 12 weeks',
          viz: 'bar',
          x: 'week',
          y: 'kcal',
          unit: 'kcal',
          sql: "SELECT strftime('%Y-W%W', local_date) AS week, CAST(SUM(active_energy_kcal) AS INTEGER) AS kcal FROM health_workout WHERE local_date >= date((SELECT MAX(local_date) FROM health_workout), '-84 day') GROUP BY week ORDER BY week",
        },
      ],
    },
  },
  {
    file: 'engagement-overview.json',
    spec: {
      id: 'engagement-overview',
      title: 'Engagement Overview',
      database: 'engagement.db',
      tiles: [
        {
          title: 'Recommendations',
          viz: 'stat',
          y: 'total',
          sql: 'SELECT COUNT(*) AS total FROM engagement_posts',
        },
        {
          title: 'Posted',
          viz: 'stat',
          y: 'posted',
          sql: "SELECT COUNT(*) AS posted FROM engagement_posts WHERE status = 'posted'",
        },
        {
          title: 'Posted and skipped per day',
          viz: 'bar',
          stack: true,
          x: 'batch_id',
          y: ['posted', 'skipped', 'open'],
          sql: "SELECT batch_id, SUM(status = 'posted') AS posted, SUM(status = 'skipped') AS skipped, SUM(status = 'recommended') AS open FROM engagement_posts GROUP BY batch_id ORDER BY batch_id",
        },
        {
          title: 'By platform',
          viz: 'table',
          sql: "SELECT platform, COUNT(*) AS recommended, SUM(status = 'posted') AS posted, SUM(status = 'skipped') AS skipped FROM engagement_posts GROUP BY platform ORDER BY platform",
        },
      ],
    },
  },
  {
    file: 'youtube-overview.json',
    spec: {
      id: 'youtube-overview',
      title: 'YouTube Overview',
      database: 'youtube-analytics.db',
      tiles: [
        {
          title: 'Views, latest window',
          viz: 'stat',
          y: 'views',
          sql: "SELECT views, period_start || ' to ' || period_end AS window FROM yt_channel_snapshots ORDER BY period_end DESC LIMIT 1",
        },
        {
          title: 'Net subscribers, latest window',
          viz: 'stat',
          y: 'net_subscribers',
          sql: 'SELECT subscribers_gained - subscribers_lost AS net_subscribers, period_start || \' to \' || period_end AS window FROM yt_channel_snapshots ORDER BY period_end DESC LIMIT 1',
        },
        {
          title: 'Views per snapshot window',
          viz: 'line',
          x: 'period_end',
          y: ['views'],
          sql: 'SELECT period_end, views FROM yt_channel_snapshots ORDER BY period_end',
        },
        {
          title: 'Top videos, latest snapshot',
          viz: 'table',
          sql: 'SELECT title, views, ROUND(avg_view_percentage, 1) AS avg_view_pct, likes, comments FROM yt_video_snapshots WHERE snapshot_date = (SELECT MAX(snapshot_date) FROM yt_video_snapshots) ORDER BY views DESC LIMIT 10',
        },
      ],
    },
  },
];

export { DASHBOARD_README, STARTER_DASHBOARDS };
