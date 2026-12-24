# HostelHub — Hostel Management System

Full-stack Hostel Management System with **Admin** and **Student** portals, automated fee reminder scheduling, UPI QR payment generation & HMAC signature verification, capacity-enforced room/bed allocation, and extended hostel operations.

## Architecture

- **Backend**: Node.js + Express + SQLite (`node:sqlite`), `node-cron` scheduler, `qrcode` UPI QR generator, JWT auth (`backend/`).
- **Frontend**: React + Vite + Lucide Icons (`frontend/`).

## Quick Start

### 1. Start the Backend
```bash
cd backend
npm install
npm start
```
The API runs on `http://localhost:5000`. On first boot, it initializes `backend/data/hostel.db`, seeds sample students/rooms/invoices/menus, and runs the automated fee reminder job.

### 2. Start the Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`.

## Login Credentials
- **Admin** (single protected admin): username `admin` / password `admin@123`
- **Students**: Student ID (e.g. `CS2024001`) or email (e.g. `aarav@hostelhub.in`) / password `student123`

## Run Backend Tests
```bash
cd backend
npm test
```

