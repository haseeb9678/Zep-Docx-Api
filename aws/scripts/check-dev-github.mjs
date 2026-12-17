const environmentUrl = "https://api.github.com/repos/haseeb9678/Zep-Docx-Api/environments/development";

async function github(url) {
    const response = await fetch(url, {
        headers: {
            Accept: "application/vnd.github+json",
            "Cache-Control": "no-cache",
            "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`GitHub environment API returned HTTP ${response.status}.`);
    return response.json();
}

try {
    const [environment, branches] = await Promise.all([
        github(environmentUrl),
        github(`${environmentUrl}/deployment-branch-policies`),
    ]);
    const reviews = environment.protection_rules.filter(rule => rule.type === "required_reviewers");
    const reviewer = reviews[0]?.reviewers?.[0];
    if (reviews.length !== 1 || reviews[0].reviewers?.length !== 1 || reviewer?.type !== "User" ||
        reviewer.reviewer?.login !== "haseeb9678" || reviews[0].prevent_self_review !== false) {
        throw new Error("Development must require approval from haseeb9678 and allow self-review.");
    }
    if (environment.can_admins_bypass !== false) {
        throw new Error("Development must disable administrator bypass.");
    }
    const policy = environment.deployment_branch_policy;
    const branch = branches.branch_policies?.[0];
    if (policy?.custom_branch_policies !== true || policy.protected_branches !== false ||
        branches.total_count !== 1 || branch?.name !== "main" || branch.type !== "branch") {
        throw new Error("Development must have exactly one deployment rule for the main branch.");
    }
    console.log("GitHub development environment matches the required reviewer and branch restrictions.");
} catch (error) {
    console.error(`GitHub development preflight failed. ${error.message}`);
    process.exitCode = 1;
}
