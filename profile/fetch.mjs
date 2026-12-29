import fs from 'node:fs/promises';
import path from 'node:path';

const config = JSON.parse(await fs.readFile('profile/config.json', 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('No GITHUB_TOKEN found. Skipping GitHub fetch (cards will use sample data).');
  process.exit(0);
}

const query = `
  query($login: String!) {
    user(login: $login) {
      followers { totalCount }
      repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
        totalCount
        nodes {
          stargazerCount
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node { name color }
            }
          }
        }
      }
      contributionsCollection {
        totalCommitContributions
        restrictedContributionsCount
        totalPullRequestContributions
        totalIssueContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
              contributionLevel
            }
          }
        }
      }
    }
  }
`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'profile-cards-generator'
  },
  body: JSON.stringify({ query, variables: { login: config.username } })
});

if (!res.ok) {
  console.error(`GitHub API error: ${res.status} ${res.statusText}`);
  process.exit(1);
}

const json = await res.json();
if (json.errors) {
  console.error('GraphQL errors:', JSON.stringify(json.errors, null, 2));
  process.exit(1);
}

const user = json.data.user;
const repos = user.repositories.nodes;
const stars = repos.reduce((sum, r) => sum + r.stargazerCount, 0);

const langMap = new Map();
for (const repo of repos) {
  for (const edge of repo.languages.edges) {
    const prev = langMap.get(edge.node.name) || 0;
    langMap.set(edge.node.name, prev + edge.size);
  }
}

const languages = [...langMap.entries()]
  .map(([name, size]) => ({ name, size }))
  .sort((a, b) => b.size - a.size);

const output = {
  fetchedAt: new Date().toISOString(),
  stats: {
    commits:
      user.contributionsCollection.totalCommitContributions +
      user.contributionsCollection.restrictedContributionsCount,
    prs: user.contributionsCollection.totalPullRequestContributions,
    issues: user.contributionsCollection.totalIssueContributions,
    stars,
    repos: user.repositories.totalCount,
    followers: user.followers.totalCount
  },
  languages,
  calendar: user.contributionsCollection.contributionCalendar
};

await fs.mkdir('profile/data', { recursive: true });
await fs.writeFile('profile/data/github.json', JSON.stringify(output, null, 2));
console.log('Saved GitHub data to profile/data/github.json');