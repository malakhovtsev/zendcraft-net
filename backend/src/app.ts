import express from 'express';
import statusRouter from './routes/status';

// The app without a listening socket, so tests can start it on any port.
const app = express();

app.use('/api', statusRouter);

export default app;
