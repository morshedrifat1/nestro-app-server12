const express = require("express");
require("dotenv").config();
const port = process.env.PORT || 5000;
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const app = express();
const cors = require("cors");

// middleware
app.use(cors());
app.use(express.json());

// firebase verify
const admin = require("firebase-admin");
const decoded = Buffer.from(process.env.FB_SECRATE_KEY, "base64").toString(
  "utf8"
);
const serviceAccount = JSON.parse(decoded);
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

// firebase token verify middleware
const verifyFirebaseToken = async (req, res, next) => {
  const authHeaderToken = req?.headers?.authorization;
  if (!authHeaderToken || !authHeaderToken.startsWith("Bearer ")) {
    return res.status(404).send({ message: "unauthorized access" });
  }
  // token decode
  const token = authHeaderToken.split(" ")[1];
  try {
    const decodedToken = await admin.auth().verifyIdToken(token);
    req.user = decodedToken;
    next();
  } catch (error) {
    console.log(error);
    return res.status(401).send({ message: "unauthorized access" });
  }
};

// verify token email
const verifyTokenEmail = async (req, res, next) => {
  const email = req.headers.email;
  const decodedEmail = req.user.email;
  if (email !== decodedEmail) {
    res.status(403).send({ message: "forbidden access" });
  }
  next();
};

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.qxglz45.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

async function run() {
  try {
    const userColl = client.db("nestroDB").collection("users");
    const postColl = client.db("nestroDB").collection("posts");
    const announcementColl = client.db("nestroDB").collection("announcements");
    const tagsColl = client.db("nestroDB").collection("tags");
    const voteColl = client.db("nestroDB").collection("votes");

    // verify admin role middleware
    const verifyAdmin = async (req, res, next) => {
      const email = req.headers.email;
      const query = { email: email };
      const findUser = await userColl.findOne(query);
      if (!findUser || findUser.role !== "admin") {
        return res.status(403).send({ message: "forbidden access" });
      }
      next();
    };

    // users post api
    app.post("/post-user", verifyFirebaseToken, async (req, res) => {
      const userInfo = req.body;
      const query = { email: userInfo.email };
      const existingUser = await userColl.findOne(query);
      if (existingUser) {
        const currentTime = new Date().toISOString();
        const updateDoc = { $set: { lastLogin: currentTime } };
        const updateResult = await userColl.updateOne(query, updateDoc);
        return res.send({
          message: "User exists, lastLogin updated",
          updateResult,
        });
      }
      const result = await userColl.insertOne(userInfo);
      res.send({ message: "New user inserted", result });
    });
    //users get api
    app.get(
      "/users",
      verifyFirebaseToken,
      verifyTokenEmail,verifyAdmin,
      async (req, res) => {
        const email = req.query.email;
        const query = {};
        if (email) {
          query.email = { $regex: email, $options: "i" };
        }
        const result = await userColl.find(query).toArray();
        res.send(result);
      }
    );
    //user profile get api
    app.get(
      "/user-profile",
      verifyFirebaseToken,
      verifyTokenEmail,
      async (req, res) => {
        const email = req.query.email;
        const query = { email: email };
        const result = await userColl.findOne(query);
        const userPostsCount = (
          await postColl.find({ userEmail: email }).toArray()
        ).length;
        result.totalPost = userPostsCount;
        res.send(result);
      }
    );

    // update user Role
    app.patch(
      "/update-role/:id",
      verifyFirebaseToken,
      verifyTokenEmail,
      verifyAdmin,
      async (req, res) => {
        try {
          const { id } = req.params;
          const query = { _id: new ObjectId(id) };
          const user = await userColl.findOne(query);
          let upDateRole = user.role === "user" ? "admin" : "user";
          const updateDocument = { $set: { role: upDateRole } };
          const result = await userColl.updateOne(query, updateDocument);
          res.send(result);
        } catch (error) {
          console.error(error);
          res.status(500).send({ message: "Internal Server Error" });
        }
      }
    );

    // content post api
    app.post(
      "/post",
      verifyFirebaseToken,
      verifyTokenEmail,
      async (req, res) => {
        const postContent = req.body;
        const result = await postColl.insertOne(postContent);
        res.send(result);
      }
    );
    //my posts api
    app.get(
      "/posts",
      verifyFirebaseToken,
      verifyTokenEmail,
      async (req, res) => {
        const email = req.query.email;
        const query = {};
        if (email) {
          query.userEmail = email;
        }
        const result = await postColl.find(query).toArray();
        res.send(result);
      }
    );
    // all posts api
    app.get(
      "/all-posts",
      async (req, res) => {
        const result = await postColl.find().toArray();
        res.send(result);
      }
    );

    // upvote and downvote data update api
    app.patch("/posts/vote/:postId", async (req, res) => {
      const { postId } = req.params;
      const { userId, type } = req.body;

      const existingVote = await voteColl.findOne({ postId, userId });

      let postUpdate = {};

      if (!existingVote) {
        await voteColl.insertOne({ postId, userId, vote: type });
        postUpdate =
          type === "up" ? { $inc: { UpVote: 1 } } : { $inc: { DownVote: 1 } };
      }
      else if (existingVote.vote === type) {
        await voteColl.deleteOne({ _id: existingVote._id });
        postUpdate =
          type === "up" ? { $inc: { UpVote: -1 } } : { $inc: { DownVote: -1 } };
      }
      else {
        await voteColl.updateOne(
          { _id: existingVote._id },
          { $set: { vote: type } }
        );
        postUpdate =
          type === "up"
            ? { $inc: { UpVote: 1, DownVote: -1 } }
            : { $inc: { UpVote: -1, DownVote: 1 } };
      }

      await postColl.updateOne({ _id: new ObjectId(postId) }, postUpdate);
      res.send({ message: "Vote updated" });
    });

    //delete post
    app.delete(
      "/post/:id",
      verifyFirebaseToken,
      verifyTokenEmail,
      async (req, res) => {
        const { id } = req.params;
        const query = { _id: new ObjectId(id) };
        const result = await postColl.deleteOne(query);
        res.send(result);
      }
    );

    //announcement post api
    app.post(
      "/announcement-post",
      verifyFirebaseToken,
      verifyTokenEmail,
      verifyAdmin,
      async (req, res) => {
        const announcementData = req.body;
        const result = await announcementColl.insertOne(announcementData);
        res.send(result);
      }
    );
    //announcement get api
    app.get(
      "/announcements",
      verifyFirebaseToken,
      verifyTokenEmail,
      async (req, res) => {
        const result = await announcementColl.find().toArray();
        res.send(result);
      }
    );

    // tags get api
    app.get('/tags', async (req, res) => {
      const result = await tagsColl.find().toArray();
      res.send(result)
    })

    // Send a ping to confirm a successful connection
    // await client.db("admin").command({ ping: 1 });
    // console.log(
    //   "Pinged your deployment. You successfully connected to MongoDB!"
    // );
  } finally {
    // Ensures that the client will close when you finish/error
    // await client.close();
  }
}
run().catch(console.dir);

app.get("/", (req, res) => {
  res.send("server is running");
});

app.listen(port, () => {
  console.log(`server is running ${port}`);
});
