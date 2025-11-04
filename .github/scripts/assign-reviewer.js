import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Octokit } from "@octokit/rest";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function assignReviewer() {
  // GitHub context from environment variables
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  const [owner, repo] = repository.split("/");
  const prNumber = parseInt(process.env.PR_NUMBER);
  const prAuthor = process.env.PR_AUTHOR;

  // Initialize Octokit
  const octokit = new Octokit({ auth: token });

  // Read CODEOWNERS file
  const codeownersPath = path.join(__dirname, "..", "CODEOWNERS");
  const codeownersContent = fs.readFileSync(codeownersPath, "utf8");

  // Parse reviewers from CODEOWNERS
  const reviewers = [];
  const lines = codeownersContent.split("\n");
  for (const line of lines) {
    if (line.trim() && !line.trim().startsWith("#")) {
      const matches = line.match(/@(\w+)/g);
      if (matches) {
        matches.forEach((match) => {
          const username = match.substring(1);
          if (!reviewers.includes(username)) {
            reviewers.push(username);
          }
        });
      }
    }
  }

  console.log("Available reviewers from CODEOWNERS:", reviewers);

  if (reviewers.length === 0) {
    console.log("No reviewers found in CODEOWNERS file");
    return;
  }

  // Filter out PR author
  const eligibleReviewers = reviewers.filter((r) => r !== prAuthor);
  console.log("Eligible reviewers:", eligibleReviewers);

  if (eligibleReviewers.length === 0) {
    console.log("No eligible reviewers available");
    return;
  }

  // Get immediately previous PR (current PR number - 1)
  const previousPRNumber = prNumber - 1;
  let lastReviewerIndex = -1;
  let isPreviousPRClosed = false;

  if (previousPRNumber > 0) {
    try {
      console.log(`Checking previous PR #${previousPRNumber}`);
      const { data: previousPR } = await octokit.rest.pulls.get({
        owner,
        repo,
        pull_number: previousPRNumber,
      });

      isPreviousPRClosed = previousPR.state === "closed";
      console.log(`Previous PR state: ${previousPR.state}`);

      // Check requested reviewers
      if (
        previousPR.requested_reviewers &&
        previousPR.requested_reviewers.length > 0
      ) {
        const lastReviewer = previousPR.requested_reviewers[0].login;
        lastReviewerIndex = eligibleReviewers.indexOf(lastReviewer);
        console.log(
          `Found last reviewer: ${lastReviewer} at index ${lastReviewerIndex}`
        );
      } else {
        // Check completed reviews
        const { data: reviews } = await octokit.rest.pulls.listReviews({
          owner,
          repo,
          pull_number: previousPRNumber,
        });

        if (reviews.length > 0) {
          const lastReviewer = reviews[0].user.login;
          lastReviewerIndex = eligibleReviewers.indexOf(lastReviewer);
          console.log(
            `Found last reviewer from reviews: ${lastReviewer} at index ${lastReviewerIndex}`
          );
        }
      }
    } catch (error) {
      console.log(
        `Previous PR #${previousPRNumber} not found or error:`,
        error.message
      );
    }
  } else {
    console.log("This is the first PR");
  }

  // Calculate next reviewer
  let nextReviewerIndex;
  if (lastReviewerIndex === -1) {
    // No previous reviewer found, start from beginning
    nextReviewerIndex = 0;
    console.log("No previous reviewer found, starting from index 0");
  } else if (isPreviousPRClosed) {
    // Previous PR is closed, reuse same reviewer
    nextReviewerIndex = lastReviewerIndex;
    console.log(
      `Previous PR is closed, reusing same reviewer at index ${nextReviewerIndex}`
    );
  } else {
    // Previous PR is open, assign next reviewer (round-robin)
    nextReviewerIndex = (lastReviewerIndex + 1) % eligibleReviewers.length;
    console.log(`Previous PR is open, next reviewer index: ${nextReviewerIndex}`);
  }

  const nextReviewer = eligibleReviewers[nextReviewerIndex];
  console.log(`Assigning reviewer: ${nextReviewer}`);

  // Assign reviewer
  await octokit.rest.pulls.requestReviewers({
    owner,
    repo,
    pull_number: prNumber,
    reviewers: [nextReviewer],
  });

  console.log(`Successfully assigned ${nextReviewer} as reviewer`);
}

assignReviewer().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
