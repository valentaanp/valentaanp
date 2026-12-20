#!/usr/bin/env node
/**
 * Auto-updates the Latest Repositories and Recent Activity sections of README.md
 * using the GitHub REST API. Zero external dependencies (requires Node.js 18+).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const README_PATH = path.join(ROOT_DIR, "README.md");

const USERNAME = process.env.GITHUB_USERNAME || "valentaanp";
const TOKEN = process.env.GITHUB_TOKEN || "";
const EXCLUDED_REPOS = new Set([USERNAME.toLowerCase(), "robertbudijr"]);
const MAX_REPOS = 6;
const MAX_ACTIVITIES = 5;

const REPOS_START = "<!-- LATEST_REPOS:START -->";
const REPOS_END = "<!-- LATEST_REPOS:END -->";
const ACTIVITY_START = "<!-- RECENT_ACTIVITY:START -->";
const ACTIVITY_END = "<!-- RECENT_ACTIVITY:END -->";

async function githubFetch(endpoint) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": `${USERNAME}-profile-updater`,
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }

  const res = await fetch(`https://api.github.com${endpoint}`, { headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub API ${endpoint} failed (${res.status}): ${body.slice(0, 200)}`);
  }
  return res.json();
}

function formatDate(isoString) {
  if (!isoString) return "—";
  const date = new Date(isoString);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function escapeTableCell(text) {
  if (!text) return "—";
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function truncate(text, maxLen = 78) {
  const clean = escapeTableCell(text);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function buildLatestReposMarkdown(repos) {
  const curated = repos
    .filter(
      (r) =>
        !r.fork &&
        !r.archived &&
        !EXCLUDED_REPOS.has(r.name.toLowerCase())
    )
    .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at))
    .slice(0, MAX_REPOS);

  if (curated.length === 0) {
    return "_No public repositories found yet._";
  }

  const header = [
    "| Repository | Description | Stack | Last Push |",
    "|:---|:---|:---:|---:|",
  ];

  const rows = curated.map((repo) => {
    const stars = repo.stargazers_count > 0 ? ` ★ ${repo.stargazers_count}` : "";
    const nameCell = `[**${repo.name}**](${repo.html_url})${stars}`;
    const descCell = repo.description
      ? truncate(repo.description)
      : repo.topics?.length
        ? truncate(repo.topics.map((t) => `#${t}`).join(" "))
        : "_No description provided_";
    const stackCell = repo.language ? `\`${repo.language}\`` : "—";
    const updatedCell = formatDate(repo.pushed_at);
    return `| ${nameCell} | ${descCell} | ${stackCell} | ${updatedCell} |`;
  });

  return [...header, ...rows].join("\n");
}

function formatEvent(event) {
  const repoName = event.repo?.name || "";
  const shortRepo = repoName.replace(`${USERNAME}/`, "");
  const repoUrl = `https://github.com/${repoName}`;
  const date = formatDate(event.created_at);

  // Skip automated profile self-updates to keep feed signal high
  if (repoName.toLowerCase() === `${USERNAME}/${USERNAME}`.toLowerCase()) {
    return null;
  }

  switch (event.type) {
    case "PushEvent": {
      const count = event.payload?.commits?.length || event.payload?.size || 1;
      const noun = count === 1 ? "commit" : "commits";
      return `- 🔨 Pushed **${count} ${noun}** to [**${shortRepo}**](${repoUrl}) · *${date}*`;
    }
    case "PullRequestEvent": {
      const action = event.payload?.action;
      const pr = event.payload?.pull_request;
      if (!pr) return null;
      const verb =
        action === "closed" && pr.merged
          ? "Merged"
          : action === "opened"
            ? "Opened"
            : action === "reopened"
              ? "Reopened"
              : null;
      if (!verb) return null;
      return `- 🔀 ${verb} PR [**#${pr.number}**](${pr.html_url}) in [**${shortRepo}**](${repoUrl}) · *${date}*`;
    }
    case "IssuesEvent": {
      const action = event.payload?.action;
      const issue = event.payload?.issue;
      if (!issue || !["opened", "closed"].includes(action)) return null;
      const icon = action === "opened" ? "📝" : "✅";
      const verb = action === "opened" ? "Opened" : "Closed";
      return `- ${icon} ${verb} issue [**#${issue.number}**](${issue.html_url}) in [**${shortRepo}**](${repoUrl}) · *${date}*`;
    }
    case "CreateEvent": {
      const refType = event.payload?.ref_type;
      const ref = event.payload?.ref;
      if (refType === "repository") {
        return `- ✨ Created repository [**${shortRepo}**](${repoUrl}) · *${date}*`;
      }
      if (refType === "branch" && ref) {
        return `- 🌿 Created branch \`${ref}\` in [**${shortRepo}**](${repoUrl}) · *${date}*`;
      }
      if (refType === "tag" && ref) {
        return `- 🏷️ Tagged \`${ref}\` in [**${shortRepo}**](${repoUrl}) · *${date}*`;
      }
      return null;
    }
    case "ReleaseEvent": {
      const tag = event.payload?.release?.tag_name;
      const url = event.payload?.release?.html_url || repoUrl;
      if (!tag) return null;
      return `- 🚀 Published release [**${tag}**](${url}) in [**${shortRepo}**](${repoUrl}) · *${date}*`;
    }
    case "WatchEvent":
      return `- ⭐ Starred [**${repoName}**](${repoUrl}) · *${date}*`;
    case "ForkEvent":
      return `- 🍴 Forked [**${repoName}**](${repoUrl}) · *${date}*`;
    default:
      return null;
  }
}

function buildRecentActivityMarkdown(events, repos) {
  const items = [];
  const seen = new Set();

  for (const event of events) {
    const line = formatEvent(event);
    if (!line || seen.has(line)) continue;
    seen.add(line);
    items.push(line);
    if (items.length >= MAX_ACTIVITIES) break;
  }

  // GitHub's Events API only retains the last 90 days; gracefully fall back to recent repo pushes
  if (items.length < MAX_ACTIVITIES) {
    const fallbackRepos = repos
      .filter((r) => !r.fork && !EXCLUDED_REPOS.has(r.name.toLowerCase()))
      .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at));

    for (const repo of fallbackRepos) {
      if (items.length >= MAX_ACTIVITIES) break;
      const alreadyMentioned = items.some((line) => line.includes(`[**${repo.name}**]`));
      if (alreadyMentioned) continue;
      const lang = repo.language ? ` (\`${repo.language}\`)` : "";
      items.push(
        `- 📦 Updated [**${repo.name}**](${repo.html_url})${lang} · *${formatDate(repo.pushed_at)}*`
      );
    }
  }

  return items.length > 0 ? items.join("\n") : "_No recent public activity yet._";
}

function replaceSection(content, startMarker, endMarker, replacement) {
  const startIdx = content.indexOf(startMarker);
  const endIdx = content.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Markers ${startMarker} ... ${endMarker} not found in README.md`);
  }

  const before = content.slice(0, startIdx + startMarker.length);
  const after = content.slice(endIdx);
  return `${before}\n${replacement}\n${after}`;
}

async function main() {
  const [repos, events] = await Promise.all([
    githubFetch(`/users/${USERNAME}/repos?sort=pushed&direction=desc&per_page=100`),
    githubFetch(`/users/${USERNAME}/events/public?per_page=30`).catch(() => []),
  ]);

  const currentReadme = fs.readFileSync(README_PATH, "utf8");
  let nextReadme = replaceSection(
    currentReadme,
    REPOS_START,
    REPOS_END,
    buildLatestReposMarkdown(repos)
  );
  nextReadme = replaceSection(
    nextReadme,
    ACTIVITY_START,
    ACTIVITY_END,
    buildRecentActivityMarkdown(events, repos)
  );

  if (nextReadme === currentReadme) {
    console.log("README.md is already up to date.");
    return;
  }

  fs.writeFileSync(README_PATH, nextReadme, "utf8");
  console.log("README.md updated successfully.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
