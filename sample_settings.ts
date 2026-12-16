import Settings from './src/settings';

export default {
  gitlab: {
    // url: 'https://gitlab.mycompany.com',
    token: '{{gitlab private token}}',
    projectId: 0,
    listArchivedProjects: true,
    sessionCookie: "",
  },
  github: {
    // baseUrl: 'https://github.mycompany.com:123/etc',
    // apiUrl: 'https://api.github.mycompany.com',
    owner: '{{repository owner (user or organization)}}',
    ownerIsOrg: false,
    token: '{{token}}',
    token_owner: '{{token_owner}}',
    repo: '{{repo}}',
    recreateRepo: false,
  },
  s3: {
    accessKeyId: '{{accessKeyId}}',
    secretAccessKey: '{{secretAccessKey}}',
    bucket: 'my-gitlab-bucket',
    region: 'us-west-1',
  },
  // Optional Azure Blob Storage for attachments (alternative to s3)
  // Provide either `connectionString`, or `accountName` + `accountKey`
  azure: {    
    accountName: '{{myaccount}}',
    accountKey: '{{accountKey}}',
    container: 'my-gitlab-container',
    // connectionString: 'DefaultEndpointsProtocol=...;AccountName=...;AccountKey=...;EndpointSuffix=core.windows.net',
    // endpoint: 'https://myaccount.blob.core.windows.net' // optional override
  },
  // Optional: store attachments on a local/network drive and upload them
  // into the GitHub repository (alternative to s3/azure; see README)
  localGithub: {
    localDir: 'D:/gitlab-attachments',  // local disk or network drive (required)
    // commitToRepo: true,              // false: no archive commit in the repo; images/videos
                                        //        still upload inline, other files keep GitLab URLs.
    repoDir: 'attachments',             // directory inside the GitHub repo (default: "attachments")
    // branch: 'main',                  // default: the repo's default branch
    maxMB: 50,                          // skip GitHub upload above this size
    // localOnly: true,                 // true: only save to localDir, never touch GitHub
  },
  usermap: {
    'username.gitlab.1': 'username.github.1',
    'username.gitlab.2': 'username.github.2',
  },
  projectmap: {
    'gitlabgroup/projectname.1': 'GitHubOrg/projectname.1',
    'gitlabgroup/projectname.2': 'GitHubOrg/projectname.2',
  },
  commitMap: {
    'gitlab-commit-hash-1': 'github-commit-hash-1',
    'gitlab-commit-hash-2': 'github-commit-hash-2',
  },
  conversion: {
    useLowerCaseLabels: true,
    addIssueInformation: true,
  },
  transfer: {
    description: true,
    milestones: true,
    labels: true,
    issues: true,
    mergeRequests: true,
    releases: true,
  },
  dryRun: false,
  exportUsers: false,
  useIssueImportAPI: true,
  usePlaceholderMilestonesForMissingMilestones: true,
  usePlaceholderIssuesForMissingIssues: true,
  useReplacementIssuesForCreationFails: true,
  useIssuesForAllMergeRequests: false,
  filterByLabel: undefined,
  trimOversizedLabelDescriptions: false,
  skipMergeRequestStates: [],
  skipMatchingComments: [],
  mergeRequests: {
    logFile: './merge-requests.json',
    log: false,
  },
} as Settings;
