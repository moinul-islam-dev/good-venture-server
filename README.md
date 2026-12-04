# Social Event Management — Backend

A learning-focused backend project for a Social Event Management application, built to practice server-side development, REST API design, authentication, and database operations.

This repository contains the backend implementation, while the frontend is maintained in a separate repository.

## Technologies Used

- **Runtime:** Node.js
- **Backend Framework:** Express.js
- **Programming Language:** JavaScript (ES Modules)
- **Database:** MongoDB
- **Authentication:** Better Auth JWT verification using JOSE
- **CORS:** Express CORS middleware
- **Environment Variables:** dotenv

## Features

- RESTful API development using Express.js.
- MongoDB database connection and collection management.
- CRUD operations for event management.
- JWT verification using remote JSON Web Key Sets (JWKS).
- JSON request and response handling.
- Environment-based configuration.

## Project Structure

```text
backend/
├── node_modules/
├── .env
├── .gitignore
├── package.json
└── index.js
```

*The structure may evolve as the project develops.*

## Getting Started

Follow these steps to run the project locally.

### 1. Clone the Repository

```bash
git clone <repository-url>
```

### 2. Navigate to the Project Directory

```bash
cd <project-folder>
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Configure Environment Variables

Create a `.env` file in the root directory and add the following variables:

```env
PORT=8000
MONGODB_URI=your_mongodb_connection_string
CLIENT_URL=your_frontend_url
```

### 5. Run the Server

Run the server using your configured npm script or Node.js entry file.

```bash
node index.js
```

The server will start on the configured port.

## Database

- **Database Name:** `good-venture`
- **Collection Name:** `events`

MongoDB is used to store and manage event-related data.

## Related Repository

**Frontend:** [Frontend Repository](<frontend-repository-url>)

The frontend is developed separately using Next.js, TypeScript, Tailwind CSS, and Shadcn UI.

## Project Purpose

This project is developed for learning and practicing full-stack web development. The primary focus is understanding backend fundamentals, connecting a database, implementing CRUD operations, handling authentication, and integrating a frontend with a backend API.

**Note:** This is a learning project, not a production-ready application.