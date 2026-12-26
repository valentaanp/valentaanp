#!/usr/bin/env node
/**
 * Draws the profile stats (assets/stats-*.svg) from the GitHub contribution
 * calendar and keeps the README alt text in step. No dependencies, Node 18+.
 */

import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const ROOT = new URL("../", import.meta.url);

const QUERY = `query ($login: String!) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        weeks { contributionDays { date weekday contributionCount } }
      }
    }
  }
}`;

const THEMES = {
  light: { strong: "#1F2328", muted: "#59636E", faint: "#D1D9E0" },
  dark: { strong: "#F0F6FC", muted: "#9198A1", faint: "#3D444D" },
};

async function fetchWeeks(login, token) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "User-Agent": "profile-stats" },
    body: JSON.stringify({ query: QUERY, variables: { login } }),
  });
  const body = await res.json().catch(() => ({}));
  const weeks = body.data?.user?.contributionsCollection.contributionCalendar.weeks;
  // Throwing here keeps the last good picture instead of publishing zeros.
  if (!res.ok || !weeks?.length) {
    throw new Error(`GitHub GraphQL failed (${res.status}): ${JSON.stringify(body.errors ?? body)}`);
  }
  return weeks.map((week) => week.contributionDays);
}

export function summarize(weeks) {
  const days = weeks.flat();
  const total = days.reduce((sum, day) => sum + day.contributionCount, 0);
  const active = days.filter((day) => day.contributionCount > 0).length;
  const weekend = days
    .filter((day) => day.weekday === 0 || day.weekday === 6)
    .reduce((sum, day) => sum + day.contributionCount, 0);

  let run = 0;
  let longest = 0;
  for (const day of days) {
    run = day.contributionCount > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }

  return {
    activePct: Math.round((active / days.length) * 100),
    weekendPct: total ? Math.round((weekend / total) * 100) : 0,
    total,
    longest,
    weekly: weeks.map((week) => week.reduce((sum, day) => sum + day.contributionCount, 0)),
  };
}

const plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

function altText(s) {
  return `In the last year: active on ${s.activePct}% of days, ${plural(s.total, "contribution")}, longest streak ${plural(s.longest, "day")}, ${s.weekendPct}% on weekends.`;
}

function drawSvg(s, theme) {
  const width = 480;
  const baseline = 150;
  const step = width / s.weekly.length;
  const peak = Math.max(...s.weekly, 1);
  const bars = s.weekly
    .map((count, i) => {
      // Square root keeps quiet weeks visible next to very busy ones.
      const height = count ? Math.max(3, Math.sqrt(count / peak) * 48) : 1;
      const color = count ? theme.strong : theme.faint;
      return `<rect x="${(i * step).toFixed(1)}" y="${(baseline - height).toFixed(1)}" width="${(step * 0.4).toFixed(1)}" height="${height.toFixed(1)}" fill="${color}"/>`;
    })
    .join("");

  const facts = [
    [s.total.toLocaleString("en-US"), s.total === 1 ? "contribution" : "contributions"],
    [plural(s.longest, "day"), "longest streak"],
    [`${s.weekendPct}%`, "on weekends"],
  ]
    .map(
      ([value, label], i) =>
        `<text x="${i * 168}" y="192" font-size="16" font-weight="600" fill="${theme.strong}">${value}</text>` +
        `<text x="${i * 168}" y="212" font-size="13" fill="${theme.muted}">${label}</text>`,
    )
    .join("\n  ");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 220" width="${width}" height="220" role="img" aria-label="${altText(s)}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif">
  <text x="-2" y="50" font-size="56" font-weight="600" letter-spacing="-2" fill="${theme.strong}">${s.activePct}%</text>
  <text x="0" y="78" font-size="14" fill="${theme.muted}">of days in the last year, I made something</text>
  ${bars}
  ${facts}
</svg>
`;
}

async function main() {
  const stats = summarize(await fetchWeeks(process.env.GITHUB_USERNAME, process.env.GITHUB_TOKEN));
  console.log(JSON.stringify(stats));

  for (const [name, theme] of Object.entries(THEMES)) {
    await writeFile(new URL(`assets/stats-${name}.svg`, ROOT), drawSvg(stats, theme));
  }

  const readmeUrl = new URL("README.md", ROOT);
  const readme = await readFile(readmeUrl, "utf8");
  await writeFile(readmeUrl, readme.replace(/(<img alt=")[^"]*(" src="\.\/assets\/stats-)/, `$1${altText(stats)}$2`));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
