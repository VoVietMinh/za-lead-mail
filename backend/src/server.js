require('dotenv').config();
const app = require('./app');

const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(`\n🚀 Lead Email Extractor API running on port ${PORT}`);
  console.log(`   Admin login: ${process.env.ADMIN_USERNAME || 'admin'} / ${process.env.ADMIN_PASSWORD || 'Admin@2024'}`);
  console.log(`   Health: http://localhost:${PORT}/health\n`);
});
