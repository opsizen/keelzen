# Run Keelzen with Docker

The ready-made image holds the whole of Keelzen: site, admin, MCP, publishing and forms, for any number of sites. It runs on
processors of the types amd64 and arm64.

1. [Start](#start)
2. [Settings](#settings)
3. [Go live](#go-live)
4. [On a server with other sites](#on-a-server-with-other-sites)
5. [Pictures](#pictures)
6. [A blog moves in](#a-blog-moves-in)
7. [Upgrade](#upgrade)
8. [Backup](#backup)
9. [The volume belongs to another user](#the-volume-belongs-to-another-user)
10. [Build the image yourself](#build-the-image-yourself)

## Start

```sh
docker run -d --name keelzen -p 8080:8080 -v keelzen-data:/data --restart unless-stopped ghcr.io/opsizen/keelzen
docker logs keelzen
```

The log ends with an address like `http://localhost:8080/_kz/setup?key=...`. The key in it keeps strangers from setting up your
installation before you do. Open the address (on a server with the name of the server instead of `localhost`), name your site, choose its
language, and store the **admin key** that the next page shows once. Then:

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
`X-Forwarded-Proto`. An nginx refuses every request above 1 MB, and with it most photos, until `client_max_body_size 25m;` stands in its
`server` block. Start the container with `-p 127.0.0.1:8080:8080`, so that only the proxy on the same machine reaches it. Then add your domain
in the admin: **Settings**, **Address of the website**. Let `www.example.com` lead to the proxy too, and tick **Send visitors of
www.example.com to example.com**. When this Keelzen has [several websites](../README.md#several-websites), add `www.example.com` as well. Nobody
is sent on from `localhost`, an IP address or a name that ends in `.localhost`, `.local` or `.test`: there you can always look at the website by
itself, beside others once you have added that name to it.

If your website was online before under `www.example.com`, keep that one as the **Main address** and send the visitors of `example.com` there.
Browsers remember where the old website led them: turned round, such visitors would go in a circle and see no page.

## On a server with other sites

Such a server has a proxy that owns the ports 80 and 443 and gets the certificates. Keelzen then opens no port of its own and joins the
network of the proxy (`docker network ls` lists it). Give every installation a folder:

```sh
mkdir -p /srv/keelzen/my-site/data /srv/keelzen/my-site/backups
cd /srv/keelzen/my-site
chown 1000:1000 data    # Keelzen runs as this user, not as root
```

Put this file into it as `compose.yml`, with your names, and for `X.Y.Z` a number from the
[list of releases](https://github.com/opsizen/keelzen/releases):

```yaml
name: my-site
services:
  keelzen:
    image: ghcr.io/opsizen/keelzen:X.Y.Z    # with its number, so that a new version comes only when you want it
    container_name: my-site
    restart: unless-stopped
    environment:
      KEELZEN_TRUST_PROXY: "*"    # right as long as no port is open: only the proxy reaches Keelzen
      VIRTUAL_HOST: www.example.com,example.com
      VIRTUAL_PORT: "8080"
      LETSENCRYPT_HOST: www.example.com,example.com
    volumes: ["./data:/data"]
    networks: [proxy]
    read_only: true
    tmpfs: ["/tmp"]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
networks:
  proxy:
    name: proxy    # the network of your proxy
    external: true
```

The three lines from `VIRTUAL_HOST` on are for **nginx-proxy** with its certificate companion. It too refuses most photos until you allow
requests above 1 MB, once for the whole proxy: `client_max_body_size 25m;` in a file of its folder `/etc/nginx/conf.d`, as
[its guide](https://github.com/nginx-proxy/nginx-proxy/tree/main/docs#proxy-wide) shows. With another proxy leave the three lines out:

- **Traefik** reads labels. Add them beside `environment`; `websecure` and `letsencrypt` are the names that your Traefik gives its HTTPS
  entry and its certificates:

  ```yaml
      labels:
        traefik.enable: "true"
        traefik.http.routers.my-site.rule: Host(`www.example.com`) || Host(`example.com`)
        traefik.http.routers.my-site.entrypoints: websecure
        traefik.http.routers.my-site.tls.certresolver: letsencrypt
        traefik.http.services.my-site.loadbalancer.server.port: "8080"
  ```

- **Caddy** has it in its own `Caddyfile`:

  ```
  www.example.com, example.com {
    reverse_proxy my-site:8080
  }
  ```

`docker compose up -d` starts Keelzen, and `docker compose logs` shows the address for the setup: open it with `https://` and your name instead
of `http://localhost:8080`. The rest is as in [Start](#start). [Settings](#settings) stand under `environment`; after a change run
`docker compose up -d` again. In the commands with `docker exec` write `my-site` instead of `keelzen`.

### Backup, upgrade and the way back there

In the folder of the site. A [backup](#backup), with the site standing still for some seconds:

```sh
docker compose stop && tar -cf "backups/$(date +%Y%m%d-%H%M).tar" data; docker compose start
```

An upgrade: make a backup, write the new number in `compose.yml`, then

```sh
docker compose pull && docker compose up -d
```

The way back is the old number in the same file and `docker compose up -d`: the version before, on the data of today
([what it does with new things](upgrade.md#what-an-older-release-does-with-new-things)). To return to the data of a backup too:

```sh
docker compose down
mv data data.today
tar -xpf backups/<file>.tar
docker compose up -d
```

### Take the address over from the site that has it now

When the old site is on the same server, nothing changes at your domain provider: only the proxy leads the address to another container.

1. Start Keelzen under a name for the trial that leads to the server, for example `new.example.com`, in place of the real names in the file
   above. In the admin, under **Search engines**, **For all pages**, tick **Hide the whole website from search engines** before you publish for
   the first time.
2. Build the site there. A blog that is on WordPress now: [Move a blog from WordPress](move-from-wordpress.md). An export file gets into this
   container with `docker exec -i my-site sh -c 'cat > /tmp/export.xml' < export.xml`; `docker cp` cannot write there.
3. When the site is ready, add the real names under **Settings**, **Address of the website**, and choose as **Main address**
   [the one that the old site had](#go-live). Take the tick of step 1 away and publish.
4. Stop the old site without deleting it, and keep it from coming back with the next start of the server:
   `docker update --restart=no old-site`, then `docker stop old-site`. Write the real names where the trial name stands and run
   `docker compose up -d`; with Caddy reload its `Caddyfile` instead.

The way back: write the trial name there again in the same way, then run `docker update --restart=unless-stopped old-site` and
`docker start old-site`.

## Pictures

Visitors get your pictures in the size that their screen needs, as AVIF or WebP. The server makes these sizes by itself as soon as you save a page
or an article that shows a picture, so that they are there when you publish. It makes one at a time, and only while it has nothing else to do, so
your pages stay as fast as ever. For the thousands of pictures of a blog that has just moved here that takes some hours. Nobody waits for a size:
until it is there, another one or the original stands in. To see how far it is:

```sh
docker exec keelzen node dist/entry/cli.js pictures
```

All sizes together take about as much room in the volume as the pictures themselves. While they are made, the container needs up to 350 MB of
memory more. When less than 1 GB is free on the disk, the server makes none in advance any more, only those that a visitor asks for.

## A blog moves in

While [a blog moves in](move-from-wordpress.md), the container needs about 400 MB of memory more. That is enough for some thousand articles and for
an export file of 100 MB. Where a container may take less, bring the articles of one year after the other.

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
