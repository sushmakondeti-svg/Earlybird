const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors());

// Specific route MUST be defined before generic middleware if using 'use' loosely, 
// but here we use specific GET
app.get('/api/mastersheet/grid', (req, res) => {
    console.log('HIT /api/mastersheet/grid');
    res.json({
        month: '2024-02',
        daysInMonth: 29,
        page: 1,
        totalCustomers: 0,
        customers: []
    });
});

app.use('/api', (req, res) => {
    console.log('HIT FALLBACK');
    res.json({ message: 'Fallback' });
});

app.listen(5001, () => console.log('Running on 5001'));
