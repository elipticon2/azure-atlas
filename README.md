# Azure Atlas

Shows how the Azure resources in a subscription or resource group depend on each other.

## Run it

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5173. Other devices on your network can open `https://<this computer's address>:5174`, which
`npm run dev` prints. The certificate is made on this computer (`lan.ts`), so each browser warns once. Try the sample data, or connect with a token from:

```bash
az account get-access-token --resource https://management.azure.com
```

The token needs read access to the scope. Reading app settings is off by default and needs more than the Reader role, for
example Website Contributor; without it Atlas says which links are missing. It is kept in this browser (`localStorage`) until
you choose Reset token, passed through the
Worker to `management.azure.com`, and never stored or logged there. With **Private mode** on, the browser calls
`management.azure.com` itself and the token never goes to the Worker. To load another scope with the same token, click the scope name in the top bar.

## How it works

- `shared/azureApi.ts` holds the Azure Resource Graph queries and the reading of app settings.
- `worker/api.ts` is a stateless Hono API that sends them to Azure. `worker/index.ts` runs it on Cloudflare and `server/` on your own server. In private mode `src/azure.ts` sends them from the browser
  instead. The two are never mixed: if a direct call fails, it is not tried through the Worker.
- `src/graph.ts` turns resources into a graph. `RULES` decides what each link means and which way it points.
- `src/folders.ts` files resources by subscription, region, and network or non-network. Inside Network resources it
  nests virtual network > subnet > virtual machine > disks and network interfaces, and private endpoints likewise. Everything else is filed by type.
- `src/theme.ts` holds the light and dark modes. The page follows the system until one is picked. Colours are in `src/styles.css`.
- `shared/resourceTypes.ts` gives types a name, folder, order and icon. Every other type is loaded too, and shown
  under its ARM type with a generic icon. Only machine extensions are left out (`SKIPPED_TYPES`).

An arrow points from a resource to what it depends on. Solid links are stated by Azure. Dashed links are
inferred, and can be switched off:

- **App settings and connection strings** that name a storage account, SQL server, key vault or web app.
  They can hold secrets, so they are off by default, and only setting names and targets are kept (`shared/settings.ts`).
  In private mode the browser reads the values; otherwise only the Worker does.

Access is a relationship of its own, drawn as dotted green lines and never counted as a dependency. It comes from
**role assignments** held by a managed identity: the identity has access to the resource, and so does everything that
uses the identity. Roles on a whole resource group or subscription are listed in the details panel instead.

Firewall allow-lists (network ACLs, SQL and Cosmos DB network rules, App Service access restrictions) are
ignored: they say who may connect, not who does. See `ALLOW_LIST` in `src/graph.ts`.

The graph draws one card per region. Click a heading to open or close it. On a network, subnet or machine, the arrow
opens and closes, and the name selects. A line is left out when one resource is drawn inside the other.

Clicking a resource selects it and opens its actions, which are also in the details panel:

- **Isolate** shows only that resource and what is connected to it within 2 levels, whichever way the links point.
- **Expand**, on another resource in the isolated view, adds what is within 2 levels of that one.

Networks and other resources that hold the connected ones stay as boxes around them. `src/isolate.ts` does the selection.

A closed folder carries the links of everything inside. `src/view.ts` works out what is drawn and where. Resources with no region, such as Traffic Manager, are under Global.
Resources Azure did not return, such as a peered network in another subscription, are under Region unknown.

## Icons

`src/icons/` holds unmodified icons from Microsoft's [Azure architecture icons](https://learn.microsoft.com/azure/architecture/icons/),
version 25. Microsoft permits their use in architectural diagrams, training materials and documentation, and
reserves all other rights. Do not crop, flip, rotate, distort or recolour them.

## Not included yet

Deployment slots, key vault access policies and diagnostic settings; roles inherited from management
groups or given through Entra groups; management group scope;
grouping for very large scopes. Loading stops at 20 pages (up to 20,000 resources).

## Checks

```bash
npm test
npm run build
```

## Your own server

```bash
npm run package:rhel
```

This makes `dist/azure-atlas-<version>-rhel9.tar.gz`, with an installer for RHEL 9 and a
[guide](server/rhel9/INSTALL.md). `server/` runs the same API as the Worker on Node.js, over HTTPS only.

## Cloudflare

`npm run deploy` publishes the same code as a Worker. It is served on a public
`workers.dev` address with no login, so anyone can open it, but they need their own Azure token to load
anything. To restrict who can open it, turn on Cloudflare Access for the Worker, or set `workersDev` to
`false` in `cloudflare.config.ts` to take the address down.
