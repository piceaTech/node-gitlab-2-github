export default interface Settings {
  dryRun: boolean;
  exportUsers: boolean;
  gitlab: GitlabSettings;
  github: GithubSettings;
  usermap: {
    [key: string]: string;
  };
  projectmap: {
    [key: string]: string;
  };
  csvImport?:{
    projectMapCsv?: string;
    gitlabProjectIdColumn?: number;
    gitlabProjectPathColumn?: number;
    githubProjectPathColumn?: number;
    }
  conversion: {
    useLowerCaseLabels: boolean;
    addIssueInformation: boolean;
  };
  transfer: {
    description: boolean;
    milestones: boolean;
    labels: boolean;
    issues: boolean;
    mergeRequests: boolean;
    releases: boolean;
  };
  useIssueImportAPI: boolean;
  usePlaceholderMilestonesForMissingMilestones: boolean;
  usePlaceholderIssuesForMissingIssues: boolean;
  useReplacementIssuesForCreationFails: boolean;
  useIssuesForAllMergeRequests: boolean;
  filterByLabel?: string;
  trimOversizedLabelDescriptions: boolean;
  skipMergeRequestStates: string[];
  skipMatchingComments: string[];
  mergeRequests: {
    logFile: string;
    log: boolean;
  };
  commitMap?: {
    [key: string]: string;
  };
  s3?: S3Settings;
  azure?: AzureBlobSettings;
  localGithub?: LocalGithubAttachmentSettings;
}

export interface GithubSettings {
  baseUrl?: string;
  apiUrl?: string;
  owner: string;
  ownerIsOrg?: boolean;
  token: string;
  token_owner: string;
  repo: string;
  timeout?: number;
  username?: string; // when is this set???
  recreateRepo?: boolean;
}

export interface GitlabSettings {
  url?: string;
  token: string;
  projectId: number;
  listArchivedProjects?: boolean;
  sessionCookie: string;
}

export interface S3Settings {
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  region: string;
}

export interface AzureBlobSettings {
  // Either provide connectionString, or accountName+accountKey
  connectionString?: string;
  accountName?: string;
  accountKey?: string;
  container: string;
  // optional: override base URL if using sovereign clouds/custom domain
  endpoint?: string; // e.g. https://<acct>.blob.core.windows.net
}

export interface LocalGithubAttachmentSettings {
  // Folder (local disk or network drive) where all attachments are stored
  localDir: string;
  // If false: do not commit files into the repository (default: true)
  commitToRepo?: boolean;
  // Directory inside the GitHub repository where files are committed (default: "attachments")
  repoDir?: string;
  // Branch to commit to (default: the repository's default branch)
  branch?: string;
  // Skip the GitHub upload for files larger than this many MB (default: 50)
  maxMB?: number;
  // If true: only store files locally, do not upload to GitHub
  localOnly?: boolean;
}
