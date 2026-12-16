import settings from '../settings';
import * as mime from 'mime-types';
import * as path from 'path';
import * as crypto from 'crypto';
import * as fs from 'fs';
import S3 from 'aws-sdk/clients/s3';
import { BlobServiceClient, StorageSharedKeyCredential } from '@azure/storage-blob';
import { GitlabHelper } from './gitlabHelper';
import { Octokit } from '@octokit/rest';
import axios from 'axios';

// Lazily-created Octokit instance used only for attachment uploads
let attachmentOctokit: Octokit | undefined;
const getAttachmentOctokit = (): Octokit => {
  if (!attachmentOctokit) {
    attachmentOctokit = new Octokit({
      auth: settings.github.token,
      baseUrl:
        settings.github.apiUrl ||
        settings.github.baseUrl ||
        'https://api.github.com',
    });
  }
  return attachmentOctokit;
};

// Cache of the repository's default branch
let defaultBranch: string | undefined;
const getDefaultBranch = async (octokit: Octokit): Promise<string> => {
  if (!defaultBranch) {
    const repo = await octokit.request('GET /repos/{owner}/{repo}', {
      owner: settings.github.owner,
      repo: settings.github.repo,
    });
    defaultBranch = repo.data.default_branch;
  }
  return defaultBranch;
};

export const sleep = (milliseconds: number) => {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
};

export const readProjectsFromCsv = (
  filePath: string,
  idColumn: number = 0,
  gitlabPathColumn: number = 1,
  githubPathColumn: number = 2
): Map<number, [string, string]> => {
  try {
    if (!fs.existsSync(filePath)) {
      throw new Error(`CSV file not found: ${filePath}`);
    }

    const content = fs.readFileSync(filePath, 'utf-8');
    const lines = content.split(/\r?\n/);
    const projectMap = new Map<number, [string, string]>();
    let headerSkipped = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      if (!line || line.startsWith('#')) {
        continue;
      }

      const values = line.split(',').map(v => v.trim());
      const maxColumn = Math.max(idColumn, gitlabPathColumn, githubPathColumn);

      if (maxColumn >= values.length) {
        console.warn(`Warning: Line ${i + 1} has only ${values.length} column(s), skipping (need column ${maxColumn})`);
        if (!headerSkipped) {
          headerSkipped = true;
        }
        continue;
      }

      const idStr = values[idColumn];
      const gitlabPath = values[gitlabPathColumn];
      const githubPath = values[githubPathColumn];

      if (!headerSkipped) {
        const num = parseInt(idStr, 10);
        if (isNaN(num) || idStr.toLowerCase().includes('id') || idStr.toLowerCase().includes('project')) {
          console.log(`Skipping CSV header row: "${line}"`);
          headerSkipped = true;
          continue;
        }
        headerSkipped = true;
      }

      if (!idStr || !gitlabPath || !githubPath) {
        console.warn(`Warning: Line ${i + 1} has empty values, skipping`);
        continue;
      }

      const projectId = parseInt(idStr, 10);
      if (isNaN(projectId)) {
        console.warn(`Warning: Line ${i + 1}: Invalid project ID "${idStr}", skipping`);
        continue;
      }

      projectMap.set(projectId, [gitlabPath, githubPath]);
    }

    if (projectMap.size === 0) {
      throw new Error(`No valid project mappings found in CSV file: ${filePath}`);
    }

    console.log(`✓ Loaded ${projectMap.size} project mappings from CSV`);
    return projectMap;
  } catch (err) {
    console.error(`Error reading project mapping CSV file: ${err.message}`);
    throw err;
  }
};

// Creates new attachments and replaces old links
export const migrateAttachments = async (
  body: string,
  githubRepoId: number | undefined,
  gitlabHelper: GitlabHelper
) => {
  // Also matches optional GitLab-specific {width=... height=...} attributes after the link
  const regexp = /(!?)\[([^\]]+)\]\((\/uploads[^)]+)\)(\{[^}]*\})?/g;

  // Maps link offset to a new name
  const offsetToAttachment: {
    [key: number]: string;
  } = {};

  // Find all local links
  const matches = body.matchAll(regexp);

  for (const match of matches) {
    const prefix = match[1] || '';
    const name = match[2];
    const url = match[3];

    const s3 = settings.s3;
    const azure = settings.azure;
    const localGh = settings.localGithub;
    if (s3 && s3.bucket) {
      const basename = path.basename(url);
      const mimeType = mime.lookup(basename);
      const attachmentBuffer = await gitlabHelper.getAttachment(url);
      if (!attachmentBuffer) {
        continue;
      }

      // // Generate file name for S3 bucket from URL
      const hash = crypto.createHash('sha256');
      hash.update(url);
      const newFileName = hash.digest('hex') + '/' + basename;
      const relativePath = githubRepoId
        ? `${githubRepoId}/${newFileName}`
        : newFileName;
      // Doesn't seem like it is easy to upload an issue to github, so upload to S3
      //https://stackoverflow.com/questions/41581151/how-to-upload-an-image-to-use-in-issue-comments-via-github-api

      // Attempt to fix issue #140
      //const s3url = `https://${s3.bucket}.s3.amazonaws.com/${relativePath}`;
      let hostname = `${s3.bucket}.s3.amazonaws.com`;
      if (s3.region) {
        hostname = `s3.${s3.region}.amazonaws.com/${s3.bucket}`;
      }
      const s3url = `https://${hostname}/${relativePath}`;

      const s3bucket = new S3();
      s3bucket.createBucket(() => {
        const params: S3.PutObjectRequest = {
          Key: relativePath,
          Body: attachmentBuffer,
          ContentType: mimeType === false ? undefined : mimeType,
          Bucket: s3.bucket,
        };

        s3bucket.upload(params, function (err, data) {
          console.log(`\tUploading ${basename} to ${s3url}... `);
          if (err) {
            console.log('ERROR: ', err);
          } else {
            console.log(`\t...Done uploading`);
          }
        });
      });

      // Add the new URL to the map
      offsetToAttachment[
        match.index as number
      ] = `${prefix}[${name}](${s3url})`;
    } else if (azure && azure.container) {
      const basename = path.basename(url);
      const mimeType = mime.lookup(basename);
      const attachmentBuffer = await gitlabHelper.getAttachment(url);
      if (!attachmentBuffer) {
        continue;
      }

      // Generate file name for Azure Blob from URL
      const hash = crypto.createHash('sha256');
      hash.update(url);
      const newFileName = hash.digest('hex') + '/' + basename;
      const relativePath = githubRepoId ? `${githubRepoId}/${newFileName}` : newFileName;

      // Build BlobServiceClient
      let blobServiceClient: BlobServiceClient;
      if (azure.connectionString) {
        blobServiceClient = BlobServiceClient.fromConnectionString(azure.connectionString);
      } else if (azure.accountName && azure.accountKey) {
        const endpoint = (azure.endpoint
          ? azure.endpoint
          : `https://${azure.accountName}.blob.core.windows.net`);
        const cred = new StorageSharedKeyCredential(azure.accountName, azure.accountKey);
        blobServiceClient = new BlobServiceClient(endpoint, cred);
      } else {
        console.log('Azure storage not configured (missing credentials). Skipping upload.');
        continue;
      }

      const containerClient = blobServiceClient.getContainerClient(azure.container);
      const blobClient = containerClient.getBlockBlobClient(relativePath);
      const contentType = mimeType === false ? undefined : (mimeType as string);
      const targetUrlBase = (azure.endpoint
        ? `${azure.endpoint}`
        : (azure.accountName ? `https://${azure.accountName}.blob.core.windows.net` : ''));
      const blobUrl = `${targetUrlBase}/${azure.container}/${relativePath}`;

      console.log(`\tUploading ${basename} to ${blobUrl}... `);
      try {
        await blobClient.uploadData(attachmentBuffer, {
          blobHTTPHeaders: contentType ? { blobContentType: contentType } : undefined,
        });
        console.log(`\t...Done uploading`);
      } catch (err) {
        console.log('ERROR: ', err);
      }

      // Add the new URL to the map
      offsetToAttachment[match.index as number] = `${prefix}[${name}](${blobUrl})`;

    } else if (localGh && localGh.localDir) {
      const basename = path.basename(url);
      const attachmentBuffer = await gitlabHelper.getAttachment(url);
      if (!attachmentBuffer) {
        continue;
      }

      // Stable file name from the GitLab URL (same scheme as the S3/Azure modes)
      const hash = crypto.createHash('sha256');
      hash.update(url);
      const relativePath = githubRepoId
        ? `${githubRepoId}/${hash.digest('hex')}/${basename}`
        : `${hash.digest('hex')}/${basename}`;

      // ------------------------------------------------------------------
      // 1) Store the attachment locally (network drive)
      // ------------------------------------------------------------------
      const localPath = path.join(localGh.localDir, relativePath);
      if (fs.existsSync(localPath)) {
        console.log(`\t${basename} already stored locally, reusing it`);
      } else {
        fs.mkdirSync(path.dirname(localPath), { recursive: true });
        fs.writeFileSync(localPath, attachmentBuffer);
        console.log(`\tSaved ${basename} to ${localPath}`);
      }

      // ------------------------------------------------------------------
      // 2) Upload the attachment into the GitHub repository
      // ------------------------------------------------------------------
      let githubUrl = '';
      const maxMB = localGh.maxMB ?? 50;
      const sizeMB = attachmentBuffer.length / (1024 * 1024);

      if (localGh.localOnly) {
        console.log('\tlocalOnly is set: skipping GitHub upload');
      } else if (settings.dryRun) {
        console.log('\tdryRun: skipping GitHub upload (file was saved locally)');
      } else if (sizeMB > maxMB) {
        console.log(
          `\tWARNING: ${basename} is ${sizeMB.toFixed(1)} MB (> ${maxMB} MB), ` +
            `skipping GitHub upload. File kept locally at ${localPath}`
        );
      } else {
        // ----------------------------------------------------------------
        // IMPORTANT: which URL ends up in the issue body?
        // - raw.githubusercontent.com links are useless here: the target
        //   repo is PRIVATE and raw.* always returns 404 for private repos.
        // - GitHub's attachment store (github.com/user-attachments/assets/)
        //   is the ONLY kind that renders images inline in private repos,
        //   but the uploads.github.com endpoint accepts IMAGES and VIDEOS
        //   ONLY: every other content type (pdf, txt, xlsx, json, ...) is
        //   rejected with 422 "content_type is not included in the list of
        //   allowed content types". Strategy:
        // 2a) commitToRepo (default true): commit the file into the repo at
        //     {repoDir}/{repoId}/{sha256-of-url}/{file}. Its blob page URL
        //     (github.com/owner/repo/blob/branch/...) is fully usable by
        //     repo members even in private repos, so it is the link used
        //     for all NON-image/video attachments.
        // 2b) images/videos only: additionally upload to the user-attachments
        //     store and use that URL so they render inline in the issue.
        //     If the store refuses the file (e.g. images > 10 MB), fall
        //     back to the repo blob URL instead of the GitLab URL.
        // ----------------------------------------------------------------
        let committed = false; // a copy of the file exists in the GitHub repo
        try {
          const octokit = getAttachmentOctokit();
          const branch = localGh.branch ?? (await getDefaultBranch(octokit));
          const repoDir = localGh.repoDir ?? 'attachments';
          const repoPath = `${repoDir}/${relativePath}`;
          const repoBlobUrl =
            `https://github.com/${settings.github.owner}/` +
            `${settings.github.repo}/blob/${branch}/${encodeURI(repoPath)}`;
          const lookedUpMime = mime.lookup(basename);
          const isInlineType =
            typeof lookedUpMime === 'string' &&
            (lookedUpMime.startsWith('image/') ||
              lookedUpMime.startsWith('video/'));

          // -------- 2a) optional durable copy inside the repository --------
          if (localGh.commitToRepo !== false) {
            // Re-runs / same attachment referenced in several issues: skip if already committed
            let alreadyInRepo = false;
            try {
              await octokit.request(
                'GET /repos/{owner}/{repo}/contents/{path}',
                {
                  owner: settings.github.owner,
                  repo: settings.github.repo,
                  path: repoPath,
                  ref: branch,
                }
              );
              alreadyInRepo = true;
            } catch (err) {
              const status = (err as any)?.status;
              if (status !== 404) {
                console.log(
                  `\tWARNING: could not check if ${repoPath} already exists ` +
                    `(${status}: ${(err as any)?.message}). Will attempt the commit anyway.`
                );
              }
            }

            if (alreadyInRepo) {
              console.log(`\t${basename} already in the repo, skipping repo commit`);
              committed = true;
            } else {
              console.log(
                `\tCommitting ${basename} to ` +
                  `${settings.github.owner}/${settings.github.repo}/${repoPath} (branch ${branch})...`
              );
              await octokit.request(
                'PUT /repos/{owner}/{repo}/contents/{path}',
                {
                  owner: settings.github.owner,
                  repo: settings.github.repo,
                  path: repoPath,
                  branch,
                  message: `Add attachment ${basename} (migrated from GitLab)`,
                  content: attachmentBuffer.toString('base64'),
                }
              );
              console.log('\t...Done committing');
              committed = true;
            }
          } else if (!isInlineType) {
            console.log(
              `\tNOTE: commitToRepo is false and ${basename} is not an image/video, ` +
                `so it cannot be uploaded to GitHub's attachment store. ` +
                `The issue link will fall back to the original GitLab URL.`
            );
          }

          // -------- 2b) user-attachments upload (images/videos only) ------
          // Undocumented but stable-in-practice endpoint, the same one the
          // GitHub CLI uses for `gh issue create --attach`. Works with a PAT,
          // but it only accepts image/* and video/* content types: every
          // other type is rejected with 422 Validation Failed.
          if (isInlineType && githubRepoId) {
            const contentType = lookedUpMime as string;
            console.log(`\tUploading ${basename} to GitHub attachment store...`);
            try {
              const uploadRes = await axios.post(
                'https://uploads.github.com/user-attachments/assets' +
                  `?name=${encodeURIComponent(basename)}` +
                  `&content_type=${encodeURIComponent(contentType)}` +
                  `&repository_id=${githubRepoId}`,
                attachmentBuffer,
                {
                  headers: {
                    Authorization: `Bearer ${settings.github.token}`,
                    Accept: 'application/json',
                    'Content-Type': contentType,
                  },
                  maxBodyLength: Infinity,
                  maxContentLength: Infinity,
                }
              );
              githubUrl =
                (uploadRes.data as any)?.browser_download_url ??
                (uploadRes.data as any)?.url ??
                (uploadRes.data as any)?.html_url ??
                '';
              console.log(`\t...Done uploading (URL: ${githubUrl})`);
            } catch (err) {
              // Store refused the file: don't lose the attachment, use the
              // repo link instead (only fails if the repo commit also failed).
              const st = (err as any)?.status;
              console.log(
                `\tWARNING: GitHub attachment store refused ${basename} ` +
                  `(${st ? st + ': ' : ''}${(err as any)?.message ?? err}). ` +
                  `The store limits images to 10 MB and only accepts ` +
                  `image/video types; using the repo link instead.`
              );
            }
          } else if (githubRepoId && !isInlineType) {
            console.log(
              `\t${basename}: not an image/video, so it cannot go to GitHub's ` +
                `attachment store; linking the committed repo file (${repoBlobUrl})`
            );
          }

          // Final URL choice: attachment-store URL for images/videos that
          // uploaded fine, otherwise the repo blob URL (repo members can
          // open it; text/PDF render in the browser, binaries offer a
          // download button).
          if (!githubUrl && committed) {
            githubUrl = repoBlobUrl;
          }
        } catch (err) {
          // A single failing attachment must not abort the issue migration:
          // log clearly and fall back to the absolute GitLab URL below.
          const status = (err as any)?.status;
          console.log(
            `\tERROR uploading ${basename} to GitHub ` +
              `(${status ? status + ': ' : ''}${(err as any)?.message ?? err})`
          );
          if (status === 403) {
            console.log(
              '\t=> Check that the GitHub token has Contents read+write permission ' +
                'and that the target branch is not protected.'
            );
          }
          if (status === 422 || status === 409) {
            console.log(
              '\t=> If this happened during the repo commit: the file may ' +
                'already exist there with different content (422/409).'
            );
          }
          console.log(
            `\tThe file is kept locally at ${localPath}; ` +
              `the issue link will point to the original GitLab URL instead.`
          );
        }
      }

      if (githubUrl) {
        offsetToAttachment[match.index as number] =
          `${prefix}[${name}](${githubUrl})`;
      } else {
        // Upload skipped or failed: fall back to the absolute GitLab URL
        const host = gitlabHelper.host.endsWith('/')
          ? gitlabHelper.host
          : gitlabHelper.host + '/';
        const attachmentUrl = host + gitlabHelper.projectPath + url;
        offsetToAttachment[match.index as number] =
          `${prefix}[${name}](${attachmentUrl})`;
      }

    } else {
      // Not using S3: default to old URL, adding absolute path
      const host = gitlabHelper.host.endsWith('/')
        ? gitlabHelper.host
        : gitlabHelper.host + '/';
      const attachmentUrl = host + gitlabHelper.projectPath + url;
      offsetToAttachment[
        match.index as number
      ] = `${prefix}[${name}](${attachmentUrl})`;
    }
  }

  return body.replace(
    regexp,
    (match, prefix, name, url, attrs, offset) => offsetToAttachment[offset]
  );
};

export const organizationUsersString = (users: string[], prefix: string): string => {
  let organizationUsers = [];
  for (let assignee of users) {
    let githubUser = settings.usermap[assignee as string];
    if (githubUser) {
      githubUser = '@' + githubUser;
    } else {
      githubUser = assignee as string;
    }
    organizationUsers.push(githubUser);
  }

  if (organizationUsers.length > 0) {
    return `\n\n**${prefix}:** ` + organizationUsers.join(', ');
  }

  return '';
}
