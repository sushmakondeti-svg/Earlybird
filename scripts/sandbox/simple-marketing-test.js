const express = require('express');
const cors = require('cors');
const app = express();
app.use(cors());

app.get('/api/marketing/dashboard', (req, res) => {
    res.json({ message: "Marketing Works" });
});

app.listen(5005, () => console.log('Test running on 5005'));
