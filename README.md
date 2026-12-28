# Azure Atlas

Shows how the Azure resources in a subscription or resource group depend on each other.

## Run it

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5173. Try the sample data, or connect with a token from:

```bash
az account get-access-token --resource https://management.azure.com
```

The token needs read access to the scope. Reading app settings needs more than the Reader role, for
example Website Contributor; without it Atlas says which links are missing. It is held in the tab's memory, passed through the local
Worker to `management.azure.com`, and never stored or logged.

## How it works

- `worker/` is a stateless Hono API. It builds the Azure Resource Graph queries and forwards them.
- `src/graph.ts` turns resources into a graph. `RULES` decides what each link means and which way it points.
- `shared/resourceTypes.ts` lists the supported types. Adding one there makes Atlas load it.

An arrow points from a resource to what it depends on. Solid links are stated by Azure. Dashed links are
inferred, and can be switched off:

- **App settings and connection strings** that name a storage account, SQL server, key vault or web app.
  They can hold secrets, so the Worker returns only setting names and targets (`shared/settings.ts`).
- **Role assignments** held by a managed identity on a drawn resource. Roles on a whole resource group or
  subscription are listed in the details panel instead.

## Not included yet

Deployment slots, key vault access policies and diagnostic settings; roles inherited from management
groups or given through Entra groups; management group scope;
grouping for very large scopes. Loading stops at 20 pages (up to 20,000 resources).

## Checks

```bash
npm test
npm run build
```

## Cloudflare

`npm run deploy` publishes the same code as a Worker. It is served on a public
`workers.dev` address with no login, so anyone can open it, but they need their own Azure token to load
anything. To restrict who can open it, turn on Cloudflare Access for the Worker, or set `workersDev` to
`false` in `cloudflare.config.ts` to take the address down.
