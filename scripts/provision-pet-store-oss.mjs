import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { readOssCredentials } from "./oss-publisher.mjs";

const REGION = "oss-cn-beijing";
const ENDPOINT = "https://oss-cn-beijing.aliyuncs.com";
const PUBLIC_BUCKET = "zhuomianling";
const PRIVATE_BUCKET = "zhuomianling-packages";
const RAM_USER = "zml-store-signer";
const RAM_POLICY_NAME = "ZmlStorePackageReadOnlyPolicy";
const SSH_HOST = "qiyue";
const REMOTE_ENV_FILE = "/etc/qiyue/zml-store.env";
const REMOTE_SIGNING_KEY = "/etc/qiyue/zml-store-signing.pem";
const REMOTE_SIGNING_PUB = "/etc/qiyue/zml-store-signing.pub.pem";

const RAM_POLICY_DOCUMENT = JSON.stringify({
  Version: "1",
  Statement: [
    {
      Effect: "Allow",
      Action: ["oss:GetObject"],
      Resource: [`acs:oss:*:*:${PRIVATE_BUCKET}/packages/*`]
    }
  ]
});

function pctEncode(value) {
  return encodeURIComponent(String(value)).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

async function ramRpc(credentials, action, extra = {}) {
  const params = {
    Action: action,
    Format: "JSON",
    Version: "2015-05-01",
    AccessKeyId: credentials.accessKeyId,
    SignatureMethod: "HMAC-SHA1",
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    SignatureVersion: "1.0",
    SignatureNonce: crypto.randomUUID(),
    ...extra
  };
  if (credentials.stsToken) params.SecurityToken = credentials.stsToken;
  const canonical = Object.keys(params)
    .sort()
    .map((key) => `${pctEncode(key)}=${pctEncode(params[key])}`)
    .join("&");
  const stringToSign = `GET&%2F&${pctEncode(canonical)}`;
  const sig = crypto
    .createHmac("sha1", `${credentials.accessKeySecret}&`)
    .update(stringToSign)
    .digest("base64");
  const url = `https://ram.aliyuncs.com/?${canonical}&Signature=${pctEncode(sig)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.Code) {
    const error = new Error(body?.Code || `RAM_HTTP_${response.status}`);
    error.code = body?.Code || `RAM_HTTP_${response.status}`;
    error.status = response.status;
    throw error;
  }
  return body;
}

function runSsh(remoteCmd, stdinText) {
  return new Promise((resolve, reject) => {
    const child = spawn("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", SSH_HOST, remoteCmd], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (code) => {
      const out = Buffer.concat(stdout).toString("utf8");
      const err = Buffer.concat(stderr).toString("utf8");
      if (code !== 0) {
        reject(new Error(`SSH command failed (exit ${code}): ${err.trim() || out.trim()}`));
        return;
      }
      resolve({ stdout: out, stderr: err });
    });
    if (stdinText !== undefined) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}

async function ensurePrivateBucket(OSS, credentials) {
  const serviceClient = new OSS({
    region: REGION,
    endpoint: ENDPOINT,
    ...credentials,
    secure: true,
    retryMax: 0,
    timeout: 15_000
  });

  let exists = false;
  try {
    await serviceClient.getBucketInfo(PRIVATE_BUCKET);
    exists = true;
  } catch (error) {
    if (error?.code === "NoSuchBucket" || error?.status === 404) {
      exists = false;
    } else if (error?.code === "AccessDenied" || error?.status === 403) {
      throw new Error(`BUCKET_TAKEN_OR_DENIED:${PRIVATE_BUCKET}`);
    } else {
      throw error;
    }
  }

  if (!exists) {
    try {
      await serviceClient.putBucket(PRIVATE_BUCKET, {
        storageClass: "Standard",
        dataRedundancyType: "LRS"
      });
      console.log(`Created OSS bucket: ${PRIVATE_BUCKET} (${REGION})`);
    } catch (error) {
      if (error?.code === "BucketAlreadyExists") {
        throw new Error(`BUCKET_ALREADY_EXISTS_OTHER:${PRIVATE_BUCKET}`);
      }
      throw error;
    }
  } else {
    console.log(`Verified existing OSS bucket: ${PRIVATE_BUCKET}`);
  }

  await serviceClient.putBucketACL(PRIVATE_BUCKET, "private");
  const aclResult = await serviceClient.getBucketACL(PRIVATE_BUCKET);
  if (aclResult?.acl !== "private") {
    throw new Error(`BUCKET_ACL_NOT_PRIVATE:${aclResult?.acl ?? "unknown"}`);
  }
  console.log(`Verified bucket ACL is private: ${PRIVATE_BUCKET}`);
}

async function ensureRamSigner(credentials) {
  try {
    await ramRpc(credentials, "CreateUser", {
      UserName: RAM_USER,
      DisplayName: "Zhuomianling Store Signer",
      Comments: "Read-only OSS presigner for zhuomianling-packages/packages/*"
    });
    console.log(`Created RAM user: ${RAM_USER}`);
  } catch (error) {
    if (error?.code === "EntityAlreadyExists.User") {
      console.log(`RAM user already exists: ${RAM_USER}`);
    } else {
      throw error;
    }
  }

  try {
    await ramRpc(credentials, "CreatePolicy", {
      PolicyName: RAM_POLICY_NAME,
      PolicyDocument: RAM_POLICY_DOCUMENT,
      Description: "Read-only GetObject on zhuomianling-packages/packages/*"
    });
    console.log(`Created RAM policy: ${RAM_POLICY_NAME}`);
  } catch (error) {
    if (error?.code === "EntityAlreadyExists.Policy") {
      const existing = await ramRpc(credentials, "GetPolicy", {
        PolicyType: "Custom",
        PolicyName: RAM_POLICY_NAME
      });
      if (existing?.DefaultPolicyVersion?.PolicyDocument !== RAM_POLICY_DOCUMENT) {
        const versions = await ramRpc(credentials, "ListPolicyVersions", {
          PolicyType: "Custom",
          PolicyName: RAM_POLICY_NAME
        });
        const nonDefault = (versions?.PolicyVersions?.PolicyVersion ?? []).filter((v) => !v.IsDefaultVersion);
        if ((versions?.PolicyVersions?.PolicyVersion ?? []).length >= 5 && nonDefault.length > 0) {
          await ramRpc(credentials, "DeletePolicyVersion", {
            PolicyName: RAM_POLICY_NAME,
            VersionId: nonDefault[nonDefault.length - 1].VersionId
          });
        }
        await ramRpc(credentials, "CreatePolicyVersion", {
          PolicyName: RAM_POLICY_NAME,
          PolicyDocument: RAM_POLICY_DOCUMENT,
          SetAsDefault: "true"
        });
        console.log(`Updated RAM policy: ${RAM_POLICY_NAME}`);
      } else {
        console.log(`RAM policy already up to date: ${RAM_POLICY_NAME}`);
      }
    } else {
      throw error;
    }
  }

  try {
    await ramRpc(credentials, "AttachPolicyToUser", {
      PolicyType: "Custom",
      PolicyName: RAM_POLICY_NAME,
      UserName: RAM_USER
    });
    console.log(`Attached ${RAM_POLICY_NAME} to ${RAM_USER}`);
  } catch (error) {
    if (error?.code === "EntityAlreadyExists.User.Policy") {
      console.log(`RAM policy already attached to ${RAM_USER}`);
    } else {
      throw error;
    }
  }
}

async function ensureRemoteSignerCredentials(credentials, rotate) {
  const checkCmd = `sudo sh -c 'if [ -f "${REMOTE_ENV_FILE}" ] && grep -q "^OSS_SIGNER_ACCESS_KEY_ID=..*" "${REMOTE_ENV_FILE}" && grep -q "^OSS_SIGNER_ACCESS_KEY_SECRET=..*" "${REMOTE_ENV_FILE}"; then echo HAS_SIGNER; else echo MISSING_SIGNER; fi'`;
  const { stdout } = await runSsh(checkCmd);
  if (stdout.trim() === "HAS_SIGNER" && !rotate) {
    console.log(`Remote ${REMOTE_ENV_FILE} already contains OSS signer credentials.`);
    return;
  }

  const listed = await ramRpc(credentials, "ListAccessKeys", { UserName: RAM_USER });
  const existingKeys = listed?.AccessKeys?.AccessKey ?? [];
  if (existingKeys.length >= 2) {
    throw new Error(`RAM_USER_KEY_LIMIT_REACHED:${RAM_USER}:${existingKeys.length}`);
  }

  const created = await ramRpc(credentials, "CreateAccessKey", { UserName: RAM_USER });
  const keyId = created?.AccessKey?.AccessKeyId;
  const keySecret = created?.AccessKey?.AccessKeySecret;
  if (!keyId || !keySecret) {
    throw new Error("RAM_CREATE_ACCESS_KEY_EMPTY");
  }

  const pyScript = `
import os, sys
from pathlib import Path

input_data = sys.stdin.read()
env_path = Path("${REMOTE_ENV_FILE}")
env_path.parent.mkdir(parents=True, exist_ok=True)
os.chmod(env_path.parent, 0o700)

lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
updates = {}
for raw in input_data.splitlines():
    if "=" in raw:
        k, v = raw.split("=", 1)
        updates[k] = v

seen = set()
new_lines = []
for line in lines:
    stripped = line.strip()
    if "=" in stripped and not stripped.startswith("#"):
        k = stripped.split("=", 1)[0]
        if k in updates:
            new_lines.append(f"{k}={updates[k]}")
            seen.add(k)
            continue
    new_lines.append(line)

for k, v in updates.items():
    if k not in seen:
        new_lines.append(f"{k}={v}")

tmp = env_path.with_name(env_path.name + ".tmp")
tmp.write_text("\\n".join(new_lines).rstrip() + "\\n", encoding="utf-8")
os.chmod(tmp, 0o600)
os.replace(tmp, env_path)
`;

  const b64 = Buffer.from(pyScript, "utf8").toString("base64");
  const remoteCmd = `sudo python3 -c "import base64; exec(base64.b64decode('${b64}').decode())"`;
  await runSsh(remoteCmd, `OSS_SIGNER_ACCESS_KEY_ID=${keyId}\nOSS_SIGNER_ACCESS_KEY_SECRET=${keySecret}\n`);
  console.log(`Provisioned new RAM AccessKey for ${RAM_USER} and wrote directly to ${REMOTE_ENV_FILE} (0600).`);
}

async function ensureRemoteEd25519KeyPair() {
  const remoteCmd = `sudo sh -c '
set -e
install -d -m 700 /etc/qiyue
if [ ! -f "${REMOTE_SIGNING_KEY}" ]; then
  openssl genpkey -algorithm ED25519 -out "${REMOTE_SIGNING_KEY}"
  chmod 600 "${REMOTE_SIGNING_KEY}"
  chown root:root "${REMOTE_SIGNING_KEY}"
fi
if [ ! -f "${REMOTE_SIGNING_PUB}" ]; then
  openssl pkey -in "${REMOTE_SIGNING_KEY}" -pubout -out "${REMOTE_SIGNING_PUB}"
  chmod 644 "${REMOTE_SIGNING_PUB}"
fi
cat "${REMOTE_SIGNING_PUB}"
'`;
  const { stdout } = await runSsh(remoteCmd);
  const pubPem = stdout.trim();
  if (!pubPem.includes("BEGIN PUBLIC KEY")) {
    throw new Error("INVALID_REMOTE_ED25519_PUBKEY");
  }
  console.log("Ed25519 signing keypair ready on qiyue. Public key (k1):");
  console.log(pubPem);
}

async function uploadInitialEndpoint(OSS, credentials) {
  const publicClient = new OSS({
    region: REGION,
    bucket: PUBLIC_BUCKET,
    endpoint: ENDPOINT,
    ...credentials,
    secure: true,
    authorizationV4: true,
    retryMax: 0,
    timeout: 15_000
  });
  const endpointPayload = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    mode: "server",
    server: {
      apiBase: "http://43.142.175.14:8082",
      telemetryEnabled: true,
      activeKeyId: "k1"
    },
    staticCatalog: {
      url: `https://${PUBLIC_BUCKET}.oss-cn-beijing.aliyuncs.com/pet-store/static-catalog.json`
    }
  };
  await publicClient.put("pet-store/endpoint.json", Buffer.from(`${JSON.stringify(endpointPayload, null, 2)}\n`, "utf8"), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-cache, max-age=60"
    }
  });
  console.log(`Uploaded pet-store/endpoint.json to ${PUBLIC_BUCKET}`);
}

const args = process.argv.slice(2);
const rotate = args.includes("--rotate-signer-key");
if (args.some((arg) => arg !== "--rotate-signer-key")) {
  console.error("Usage: node scripts/provision-pet-store-oss.mjs [--rotate-signer-key]");
  process.exit(1);
}

try {
  if (process.env.DEBUG || process.env.NODE_DEBUG) {
    throw new Error("DEBUG/NODE_DEBUG must be unset before calling OSS/RAM APIs.");
  }
  const credentials = readOssCredentials();
  const { default: OSS } = await import("ali-oss");
  await ensurePrivateBucket(OSS, credentials);
  await ensureRamSigner(credentials);
  await ensureRemoteSignerCredentials(credentials, rotate);
  await ensureRemoteEd25519KeyPair();
  await uploadInitialEndpoint(OSS, credentials);
  console.log("Phase 1 cloud infrastructure provisioning succeeded.");
} catch (error) {
  console.error(`Provisioning failed: ${error?.code || error?.message || "UNKNOWN_ERROR"}`);
  process.exitCode = 1;
}
