const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 8080;
const client = new MongoClient(process.env.MONGODB_URI);
let db;

// Parses texts into JS objects in the request body. Without it req.body would stay undefined and crash the POST and PUT routes.
app.use(express.json());
// CORS Function which adds permission headers between domains(github pages and render)
app.use((req,res,next)=>{
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Content-Type');
    next();
});
// Any request is logged with its time to complete and date in ISO format once the response has been sent
app.use((req,res,next)=>{
    const start = Date.now();
    res.on('finish', ()=>{
        const time = Date.now() - start;
        console.log(`${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${time}ms`);
    });
    next();
})
// Order matters here. The reason I put this above the route below it is if a request is made to /images and succeeds it sends the file. 
// If not it calls next() and the 404 handler returns not found.
app.use('/images', express.static(path.join(__dirname, 'images')));

app.use('/images',(req,res)=>{
    res.status(404).json({error: 'Image not found' });
});
// Returns all lessons from the mongo collection "lessons" in an array. 
// Asynchronous meaning the server wont wait for the response to resolve before handling other requests while await pauses the function until mongo replies.
app.get('/lessons',async(req,res)=>{
    const lessons = await db.collection('lessons').find({}).toArray();
    res.json(lessons);
});
//Takes the req body as the order and checks its contents are valid. Returns 400 for invalid and 201 + inserted into new orders collection when valid.
app.post('/orders',async(req,res)=>{
    const order = req.body;
    if (!order.name || !order.phone || !Array.isArray(order.lessons)){
        return res.status(400).json({error: 'Name,Phone and Lessons are required'})
    };
    const result = await db.collection('orders').insertOne(order);
    res.status(201).json({message: 'Order saved', id: result.insertedId});
});
// Counts how many spaces have been bought for one lesson. $unwind splits each order into a document per lesson,
// $match keeps the document for the lessonid in the url,
// $group and $sum groups by lessonId and calculates the amount of spaces bought by adding it into one pile and then returning it. If nothing matches enrolled is 0.
app.get('/enrolment/:lessonid',async (req,res)=>{
    const lessonId = req.params.lessonid;
    const result = await db.collection('orders').aggregate([
        {$unwind: '$lessons'},
        {$match: {'lessons.lessonId':lessonId}},
        {$group: {_id: '$lessons.lessonId', enrolled: {$sum: '$lessons.spaces'}}}
    ]).toArray();
    
    const enrolled = result.length > 0 ? result[0].enrolled : 0;
    res.json({lessonId: lessonId, enrolled: enrolled});

});
// Takes the search query and returns all lessons if empty.Special characters are escaped in the safe const and i makes search query case insensitive.
// $or returns a lesson if any of the 4 fields contain the search query.
// Price and space are numbers so have to be converted to string and then any matches are returned.
app.get('/search', async(req,res)=>{
    const q = (req.query.q || '').trim();
    if ( q === ''){
        return res.json(await db.collection('lessons').find({}).toArray());
    }
    const safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(safe, 'i');

    const lessons = await db.collection('lessons').find({
        $or: [
            {topic: regex},
            {location: regex},
            {$expr: {$regexMatch: {input: {$toString: '$price'},regex: safe, options: 'i'}}},
            {$expr: {$regexMatch: {input: {$toString: '$space'},regex: safe, options: 'i'}}}
        ]
    }).toArray();
    res.json(lessons);
});
// Checks for a valid lesson id(returns 400 for invalid), $set updates only the fields in the body defined.
// An incorrect id in the right format would return 0 from mongo and lesson updated would still fire so the 404 handler prevents that.
app.put('/lessons/:id', async(req,res)=>{
    if (!ObjectId.isValid(req.params.id)){
        return res.status(400).json({error: 'Invalid lesson id'});
    }
    const result = await db.collection('lessons').updateOne(
    { _id: new ObjectId(req.params.id) }, { $set: req.body });
    
    if (result.matchedCount === 0){
        return res.status(404).json({error: 'Lesson not found'})
    }
    res.json({message: 'Lesson updated'});
});
// Returns all teachers in the teachers collection so vue can fill the dropdown
app.get('/teachers', async(req,res)=>{
    const teachers = await db.collection('teachers').find({}).toArray();
    res.json(teachers);
});
// Request for a teacher is checked via its id. If malformed, the handler returns 400. mongo then finds the teacher which corresponds with the req id.
// The 404 handler fires if the teachers id doesnt match in the collection. The lessons that match the teachers lesson ids (via $in) are then returned.
app.get('/teachers/:id/lessons',async(req,res)=>{
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({error: 'Invalid teacher id'});
    const teacher = await db.collection('teachers').findOne({_id: new ObjectId(req.params.id)});
    if (!teacher) return res.status(404).json({error: 'Teacher not found'});
    const lessons = await db.collection('lessons').find({_id: {$in: teacher.lessonIds}}).toArray();
    res.json(lessons)
    
})
// Connects to the mongoclient and starts the server on process.env.PORT(render port) or falls back to 8080.
// only after db connects so db is set before any request arrives.
client.connect().then(()=>{
    db = client.db('afterschool');
    app.listen(PORT,() => console.log(`Server running on Port ${PORT}`));
});