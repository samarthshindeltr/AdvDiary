"""Read-only manual Firestore snapshot for the AdvDiary pilot. Requires Python 3, gcloud and GnuPG."""
import datetime as dt
import getpass
import json
import os
import pathlib
import re
import subprocess
import sys
import urllib.request

GROUPS = ('cases', 'hearings', 'caseFinances', 'caseActivity', 'hearingMutationReceipts',
          'workspaces', 'members', 'profiles', 'userWorkspaces', 'invitations', 'casePrivacyAudits')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError('Redirect refused')


def collect(local):
    host = os.getenv('FIRESTORE_EMULATOR_HOST', '')
    if local:
        if not re.fullmatch(r'127\.0\.0\.1:\d+', host):
            raise ValueError('Local emulator required')
        project, token, base = 'demo-advdiary', 'owner', 'http://' + host
    else:
        if host:
            raise ValueError('Unexpected emulator')
        project, base = 'adv-diary-100ff', 'https://firestore.googleapis.com'
        token = subprocess.check_output(['gcloud', 'auth', 'print-access-token'], text=True).strip()
    prefix = 'projects/' + project + '/databases/(default)/documents'
    url = base + '/v1/' + prefix + ':runQuery'
    at = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=5)).strftime('%Y-%m-%dT%H:%M:%SZ')
    docs = {}
    counts = {}
    opener = urllib.request.build_opener(NoRedirect())
    for group in GROUPS:
        query = {'structuredQuery': {'from': [{'collectionId': group, 'allDescendants': True}]}}
        if not local:
            query['readTime'] = at
        req = urllib.request.Request(url, json.dumps(query).encode(), {
            'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
        with opener.open(req, timeout=90) as response:
            rows = json.load(response)
        if not isinstance(rows, list) or not rows:
            raise ValueError('Missing query response')
        counts[group] = 0
        for row in rows:
            if 'error' in row or not ('readTime' in row or 'document' in row):
                raise ValueError('Incomplete response')
            if 'document' not in row:
                continue
            doc = row['document']
            name = doc['name']
            if not name.startswith(prefix + '/') or name in docs or name.split('/')[-2] != group:
                raise ValueError('Unexpected path')
            docs[name] = doc
            counts[group] += 1
    if not counts['cases'] or not counts['hearings']:
        raise ValueError('Unexpected empty snapshot')
    counts['legacyHearings'] = sum('/cases/' in n and n.split('/')[-2] == 'hearings' for n in docs)
    return dict(project=project, readTime=at, counts=counts, documents=docs)


def crypt(data, secret, decrypt=False):
    pathlib.Path(os.environ.get("GNUPGHOME", pathlib.Path.home() / ".gnupg")).mkdir(mode=0o700, exist_ok=True)
    read, write = os.pipe()
    try:
        os.write(write, secret.encode() + b'\n')
        os.close(write)
        args = ['gpg', '--no-options', '--batch', '--no-symkey-cache', '--pinentry-mode',
                'loopback', '--passphrase-fd', str(read), '--output', '-']
        args += ['--decrypt'] if decrypt else ['--symmetric', '--cipher-algo', 'AES256']
        return subprocess.run(args, pass_fds=(read,), input=data, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, check=True).stdout
    finally:
        os.close(read)


def main():
    os.umask(0o077)
    if sys.argv[1:] != ['--production-read-only'] or not sys.stdin.isatty():
        sys.exit('Use an interactive terminal with --production-read-only')
    secret = getpass.getpass('New backup passphrase (16+ characters): ')
    if not 16 <= len(secret) <= 256 or secret != getpass.getpass('Repeat passphrase: '):
        sys.exit('Passphrases must match and be 16 to 256 characters.')
    snapshot = collect(False)
    raw = json.dumps(snapshot, ensure_ascii=False, allow_nan=False).encode()
    archive = crypt(raw, secret)
    target = pathlib.Path.home() / ('AdvDiary-' + snapshot['readTime'].replace(':', '') + '.json.gpg')
    with target.open('xb') as out:
        out.write(archive)
        out.flush()
        os.fsync(out.fileno())
    if crypt(target.read_bytes(), secret, True) != raw:
        sys.exit('Backup verification failed')
    print('VERIFIED', target.name, json.dumps(snapshot['counts']))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        sys.exit('Backup incomplete. ' + type(error).__name__ + ' ' + str(getattr(error, 'code', '')))
