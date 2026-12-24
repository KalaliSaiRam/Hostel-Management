# Deployment

## Render backend

1. Push this repository to GitHub.
2. In Render, choose **New > Blueprint** and select the repository.
3. Render will read `render.yaml`.
4. Add an external managed MySQL database. The current backend requires MySQL.
5. Set these Render environment variables:
   - `DATABASE_URL` (the complete Raff MySQL URL)
   - `MYSQL_HOST`
   - `MYSQL_PORT`
   - `MYSQL_USER`
   - `MYSQL_PASSWORD`
   - `MYSQL_DATABASE`
   - `FRONTEND_URL=https://hostel-management-dun-three.vercel.app`
   - `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`, if email is required
6. Deploy and verify `https://<render-service>.onrender.com/api/health`.

## Vercel frontend

1. In Vercel, import the repository.
2. Set the project root directory to `frontend`.
3. Set `VITE_API_BASE_URL` to `https://<render-service>.onrender.com/api`.
   - For this deployment, use `https://hostel-management-v1d9.onrender.com/api`.
4. Deploy.
5. Copy the Vercel URL into the Render `FRONTEND_URL` environment variable.
6. Redeploy the Render service.

The frontend configuration is in `frontend/vercel.json`, and the backend configuration is in `render.yaml`.
