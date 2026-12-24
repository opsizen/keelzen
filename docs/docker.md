# Run Keelzen with Docker

The ready-made image holds the whole of Keelzen: site, admin, MCP, publishing and forms, for any number of sites. It runs on
processors of the types amd64 and arm64.

1. [Start](#start)
2. [Settings](#settings)
3. [Go live](#go-live)
4. [Upgrade](#upgrade)
5. [Backup](#backup)
6. [The volume belongs to another user](#the-volume-belongs-to-another-user)
7. [Build the image yourself](#build-the-image-yourself)

## Start

```sh
docker run -d --name keelzen -p 8080:8080 -v keelzen-data:/data --restart unless-stopped ghcr.io/opsizen/keelzen
docker logs keelzen
```

The log ends with an address like `http://localhost:8080/_kz/setup?key=...`. The key in it keeps strangers from setting up your
installation before you do. Open the address (on a server with the name of the server instead of `localhost`), name your site, and
store the **admin key** that the next page shows once. Then:

- the site is on `http://localhost:8080/`; visitors see only that it is not published yet, until its first publish
- the admin is on `http://localhost:8080/admin/`: sign in with the email and password you chose, or with the admin key
- agents connect to `http://localhost:8080/mcp` with the header `Authorization: Bearer <key>`

`-v keelzen-data:/data` keeps all your data in the volume `keelzen-data`, outside the container. Leave it out and the data is lost to you
when the container is replaced.

If port 8080 is taken, change the first number only: `-p 8081:8080`. The log still says 8080, because it shows the port inside the
container.

## Settings

Pass the [settings](../README.md#settings) with `-e`, for example `-e KEELZEN_SETUP_KEY=...` for a setup key of your own. Settings
belong to the container: to change one, remove the container and start it again with the new value, as for an
[upgrade](#upgrade).

The command line is in the container too:

```sh
docker exec keelzen node dist/entry/cli.js help
docker exec keelzen node dist/entry/cli.js token create --name claude --scopes publish --site my-site
```

## Go live

Put a reverse proxy with HTTPS (Caddy, nginx or the one of your host) in front of the port and let it pass on the `Host` header and
`X-Forwarded-Proto`. Start the container with `-p 127.0.0.1:8080:8080`, so that only the proxy on the same machine reaches it. Then
add your domain in the admin: **Settings**, **Address of the website**.

## Upgrade

Make a [backup](#backup). Then get the new image and replace the container:

```sh
docker pull ghcr.io/opsizen/keelzen
docker rm -f keelzen
docker run -d --name keelzen -p 8080:8080 -v keelzen-data:/data --restart unless-stopped ghcr.io/opsizen/keelzen
```

Use the same `docker run` command as the first time, with the same `-v` and your `-e` settings. The data stays in the volume.
[CHANGELOG.md](../CHANGELOG.md) says what is new.

Without a version you get the newest release. To choose the version yourself, write it behind the name, with a number from the
[list of releases](https://github.com/opsizen/keelzen/releases): `ghcr.io/opsizen/keelzen:<version>`.

## Backup

Stop Keelzen, write the volume into one file in the current folder, and start it again:

```sh
docker stop keelzen
docker run --rm --user 0 --entrypoint tar -v keelzen-data:/data -v "$PWD":/backup ghcr.io/opsizen/keelzen -czf /backup/keelzen-backup.tar.gz -C /data .
docker start keelzen
```

The file holds the data of your visitors, so keep it private, and not only on this machine.

To restore it, remove the container and put the file into a new volume, here `keelzen-data-2`:

```sh
docker rm -f keelzen
docker run --rm --user 0 --entrypoint tar -v keelzen-data-2:/data -v "$PWD":/backup ghcr.io/opsizen/keelzen -xzf /backup/keelzen-backup.tar.gz -C /data
```

Then start Keelzen as in [Start](#start) with `-v keelzen-data-2:/data`. The old volume stays until you remove it. The copy also brings back the
people and tokens of its day: [what to do then](people.md#after-a-backup-is-put-back).

## The volume belongs to another user

In the container Keelzen runs as user 1000, not as root. A new volume belongs to this user by itself. A folder of the host
(`-v /srv/keelzen:/data`) or a volume that another program has filled may not. Then Keelzen does not start, and `docker logs keelzen`
says:

```
Keelzen cannot write to its data folder /data (EACCES: /data/sites).
```

Give the volume or folder to user 1000 once, then start the container again:

```sh
docker run --rm --user 0 --entrypoint chown -v keelzen-data:/data ghcr.io/opsizen/keelzen -R 1000:1000 /data
docker restart keelzen
```

## Build the image yourself

You need this only when you changed the source. In a [source checkout](../README.md#install-from-source):

```sh
npm run docker:build
```

This makes the image `keelzen`; use this name in the commands above instead of `ghcr.io/opsizen/keelzen`. To upgrade, run `git pull` and
`npm run docker:build` instead of `docker pull`.

To bring your image to a server without a registry, `npm run docker:save` writes `dist-image/keelzen-<version>.tar.gz`; load it there
with `docker load -i <file>`.
