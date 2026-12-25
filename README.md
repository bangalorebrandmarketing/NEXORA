# NEXORA
### Business Management & Operations Platform

> One platform. Every lead. Every client. Every project. Every operation.

NEXORA is an integrated business management platform built for Bangalore Brand Marketing (BBM) to manage the complete business lifecycle — from lead generation and client acquisition to project delivery, finance, and client retention.

---

## 🚀 Application Preview

### Dashboard Preview

The dashboard should be the first screen displayed after authentication.

It must provide a real-time overview of:

- Total leads and lead conversion rate
- Follow-ups due today and overdue
- Active clients and projects
- Upcoming deliverables and deadlines
- Monthly revenue and pending payments
- Project profitability and expenses
- Team workload and man-hours
- Recent business activities

**Development requirement:** Build a functional dashboard with realistic demo data so the application can be previewed immediately during development.

Run the application locally:

```bash
npm install
npm run dev
```

Open: http://localhost:3000

---

## 📌 Core Modules

| Module | Functionality |
|---|---|
| Dashboard | Business overview and analytics |
| CRM | Lead capture, qualification and conversion |
| Sales | Discovery, research, BRD and quotations |
| Clients | Client profiles and relationship management |
| Services | Service catalogue and pricing |
| Projects | One-time projects and recurring retainers |
| Tasks | Assignment, deadlines and progress |
| Documents | BRDs, quotations, agreements and invoices |
| Manpower | Employee, contractor and hourly costing |
| Finance | Revenue, expenses, payments and profitability |
| Follow-ups | Calls, reminders and calendar |
| Integrations | WhatsApp, Meta, Google and email |
| AI Assistant | Research, document generation and insights |
| Reports | Performance and business intelligence |
| Settings | Users, permissions and configurations |

---

## 🛠 Technology Stack

- Frontend: Next.js + TypeScript
- UI: Tailwind CSS + shadcn/ui
- Backend: Next.js Server Actions / API Routes
- Database: Supabase PostgreSQL
- Authentication: Supabase Auth
- File Storage: Private Supabase Storage
- Charts: Recharts
- AI: Ollama (default), Claude (optional)
- Deployment: Vercel or compatible hosting
- Mobile: PWA first, Android APK through Capacitor

---

## 🔐 Authentication & Security

- Secure login and logout
- Role-based access control
- Protected application routes
- Database Row Level Security
- Secure environment variables
- Private document storage
- Audit logs for important operations

---

## 🔄 Business Workflow

```text
LEAD CAPTURE
     ↓
CONTACT & FOLLOW-UP
     ↓
MANUAL QUALIFICATION
     ↓
DISCOVERY & RESEARCH
     ↓
REQUIREMENTS & BRD
     ↓
QUOTATION
     ↓
AGREEMENT & SIGNATURE
     ↓
ADVANCE PAYMENT
     ↓
CLIENT ONBOARDING
     ↓
PROJECT EXECUTION
     ↓
DELIVERY & APPROVAL
     ↓
PAYMENT & CLOSURE
     ↓
RETENTION & RENEWAL
```

---

## 📂 Project Structure

```text
nexora/
├── README.md
├── package.json
├── .env.example
├── public/
├── src/
│   ├── app/
│   ├── components/
│   ├── modules/
│   ├── hooks/
│   ├── lib/
│   ├── services/
│   ├── types/
│   └── styles/
├── supabase/
│   ├── migrations/
│   └── seed.sql
└── tests/
```

---

## ⚙️ Environment Variables

Create a `.env.local` file.

```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=

ANTHROPIC_API_KEY=

META_APP_ID=
META_APP_SECRET=

WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_VERIFY_TOKEN=

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
```

Never commit `.env.local` or expose secret keys in frontend code.

---

## 🧪 Development Requirements

1. Build a fully functional application, not just a static prototype.
2. Start with authentication and the dashboard.
3. Use reusable components and modular architecture.
4. Implement database schemas and migrations.
5. Include realistic seed data for preview.
6. Ensure every dashboard navigation item works.
7. Add loading, empty, success and error states.
8. Make the UI responsive for desktop and mobile.
9. Implement integrations through secure backend services.
10. Maintain a `BUILD_STATUS.md` documenting completed and pending work.

---

## 🎨 Design Direction

- Premium dark interface.
- Charcoal and deep neutral backgrounds.
- Ivory and beige surfaces where appropriate.
- Muted burnt-orange accent.
- Clean typography and structured spacing.
- Minimal, professional dashboard.
- Responsive layouts.
- Avoid unnecessary animations and visual clutter.

---

## 📈 Development Roadmap

- [ ] Phase 1 — Project setup and authentication
- [ ] Phase 2 — Dashboard and application layout
- [ ] Phase 3 — CRM and lead management
- [ ] Phase 4 — Sales and document generation
- [ ] Phase 5 — Clients and service catalogue
- [ ] Phase 6 — Projects, retainers and tasks
- [ ] Phase 7 — Manpower and time tracking
- [ ] Phase 8 — Finance and profitability
- [ ] Phase 9 — Integrations and AI assistant
- [ ] Phase 10 — Analytics, testing and deployment
- [ ] Phase 11 — Android application

---

**Built for Bangalore Brand Marketing (BBM).**

NEXORA — One platform. Complete business control.
