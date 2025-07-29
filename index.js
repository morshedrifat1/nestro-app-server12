const express = require("express");
require("dotenv").config();
const port = process.env.PORT || 5000;
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const app = express();
const cors = require("cors");
const stripe = require("stripe")(process.env.STRIPE_SECRATE_KEY);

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
    const commentsColl = client.db("nestroDB").collection("comments");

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
    //users manage get api
    app.get(
      "/users",
      verifyFirebaseToken,
      verifyTokenEmail,
      verifyAdmin,
      async (req, res) => {
        try {
          const email = req.query.email;
          const page = parseInt(req.query.page);
          const limit = parseInt(req.query.limit);
          const skip = (page - 1) * limit;

          const query = {};
          if (email) {
            query.email = { $regex: email, $options: "i" };
          }
          const totalUsers = await userColl.countDocuments(query);
          const users = await userColl
            .find(query)
            .skip(skip)
            .limit(limit)
            .toArray();

          res.send({
            users,
            totalPages: Math.ceil(totalUsers / limit),
          });
        } catch (error) {
          console.error("User fetch error:", error);
          res.status(500).json({ message: "Server error" });
        }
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
        const recentPosts = await postColl
          .find({ userEmail: email })
          .sort({ createdAt: -1 })
          .limit(3)
          .toArray();
        result.totalPost = userPostsCount;
        result.recentPosts = recentPosts;
        res.send(result);
      }
    );
    //admin profile get api
    app.get(
      "/admin-profile",
      verifyFirebaseToken,
      verifyTokenEmail,
      verifyAdmin,
      async (req, res) => {
        const email = req.query.email;
        const query = { email: email, role: "admin" };
        const result = await userColl.findOne(query);
        const totalPost = (await postColl.find().toArray()).length;
        const totalComment = (await commentsColl.find().toArray()).length;
        const totalVotes = (await voteColl.find().toArray()).length;
        const totalUser = (await userColl.find().toArray()).length;
        result.totalPost = totalPost;
        result.totalComment = totalComment;
        result.totalVotes = totalVotes;
        result.totalUser = totalUser;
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

    // PATCH: Update membership
    app.patch(
      "/users/membership",
      verifyFirebaseToken,
      verifyTokenEmail,
      async (req, res) => {
        try {
          const { membership, email } = req.body;
          const result = await userColl.updateOne(
            { email: email },
            { $set: { membership: membership } }
          );

          res.send({
            result,
            message: "Membership updated to " + membership,
          });
        } catch (error) {
          res.status(500).send({ error: error.message });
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
        try {
          const email = req.query.email;
          const page = parseInt(req.query.page);
          const limit = parseInt(req.query.limit);
          const skip = (page - 1) * limit;

          const query = {};
          if (email) {
            query.userEmail = email;
          }
          const totalPosts = await postColl.countDocuments(query);

          const posts = await postColl
            .find(query)
            .sort({ postTime: -1 })
            .skip(skip)
            .limit(limit)
            .toArray();

          // Inject comments into each post
          for (const post of posts) {
            const postId = post._id.toString();
            const postComments = await commentsColl.find({ postId }).toArray();
            post.postComments = postComments;
          }

          res.send({
            posts,
            totalPages: Math.ceil(totalPosts / limit),
          });
        } catch (error) {
          console.error("Post fetch error:", error);
          res.status(500).json({ message: "Server error" });
        }
      }
    );

    // get reported comment
    app.get(
      "/reported-comments",
      verifyFirebaseToken,
      verifyTokenEmail,
      verifyAdmin,
      async (req, res) => {
        try {
          const page = parseInt(req.query.page);
          const limit = parseInt(req.query.limit);
          const skip = (page - 1) * limit;

          const query = { report: { $exists: true, $ne: "" } };

          const total = await commentsColl.countDocuments(query);
          const reportedComments = await commentsColl
            .find(query)
            .skip(skip)
            .limit(limit)
            .toArray();

          res.send({
            totalPages: Math.ceil(total / limit),
            comments: reportedComments,
          });
        } catch (error) {
          console.error("Pagination error:", error);
          res.status(500).json({ message: "Server error" });
        }
      }
    );
    // delete reported comment
    app.delete("/reported-comment/:id", async (req, res) => {
      try {
        const { id } = req.params;

        const comment = await commentsColl.findOne({ _id: new ObjectId(id) });

        // Delete the comment
        const deleteResult = await commentsColl.deleteOne({
          _id: new ObjectId(id),
        });

        if (deleteResult.deletedCount) {
          // Update the corresponding post: decrement comment count
          await postColl.updateOne(
            { _id: new ObjectId(comment.postId) },
            { $inc: { Comments: -1 } }
          );
        }
        res.send(deleteResult);
      } catch (error) {
        console.error("Delete error:", error);
        res.status(500).json({ message: "Server error" });
      }
    });

    // single post comments api
    app.get(
      "/comments-report/:postId",
      verifyFirebaseToken,
      verifyTokenEmail,
      async (req, res) => {
        try {
          const { postId } = req.params;
          const page = parseInt(req.query.page);
          const limit = parseInt(req.query.limit);
          const skip = (page - 1) * limit;

          const query = { postId: postId };

          const totalComments = await commentsColl.countDocuments(query);

          const comments = await commentsColl
            .find(query)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .toArray();

          res.send({
            comments,
            totalPages: Math.ceil(totalComments / limit),
          });
        } catch (error) {
          console.error("SERVER ERROR:", error);
          res.status(500).send({ message: "Server Error" });
        }
      }
    );


    // comment report post api
    app.post("/report-comment/:commentId", async (req, res) => {
      try {
        const { commentId } = req.params;
        const { report } = req.body;
        const result = await commentsColl.updateOne(
          { _id: new ObjectId(commentId) },
          { $set: { report: report } }
        );
        res.send(result);
      } catch (error) {
        console.error("Error reporting comment:", error);
        res.status(500).json({ message: "Server error" });
      }
    });

    // post details get api

    app.get("/post/:id", async (req, res) => {
      try {
        const { id } = req.params;
        const post = await postColl.findOne({ _id: new ObjectId(id) });
        res.json(post);
      } catch (error) {
        console.error("SERVER ERROR:", error);
        res.status(500).json({ message: "Server Error" });
      }
    });
    // all posts api
    app.get("/all-posts", async (req, res) => {
      try {
        const { tag, search, sort, page, limit } = req.query;

        const pageNum = parseInt(page) || 1;
        const limitNum = parseInt(limit) || 5;
        const skip = (pageNum - 1) * limitNum;

        const filter = {};

        if (tag) filter.postTag = tag;

        if (search && search.trim() !== "") {
          filter.$or = [
            { postTitle: { $regex: search, $options: "i" } },
            { postDescription: { $regex: search, $options: "i" } },
            { postTag: { $regex: search, $options: "i" } },
          ];
        }

        const pipeline = [{ $match: filter }];

        if (sort === "popular") {
          // Add popularity field
          pipeline.push({
            $addFields: {
              popularity: {
                $subtract: [
                  { $ifNull: ["$UpVote", 0] },
                  { $ifNull: ["$DownVote", 0] },
                ],
              },
            },
          });
          // Sort by popularity descending first
          pipeline.push({ $sort: { popularity: -1, postTime: -1 } });
        } else {
          // Sort by recent (postTime descending)
          pipeline.push({ $sort: { postTime: -1 } });
        }

        pipeline.push({ $skip: skip });
        pipeline.push({ $limit: limitNum });

        const posts = await postColl.aggregate(pipeline).toArray();
        const total = await postColl.countDocuments(filter);

        res.json({
          posts,
          totalPosts: total,
          totalPages: Math.ceil(total / limitNum),
          currentPage: pageNum,
        });
      } catch (error) {
        console.error("SERVER ERROR:", error);
        res.status(500).json({ message: "Server Error" });
      }
    });

    // comment post api
    app.post(
      "/post-comment",
      verifyFirebaseToken,
      verifyTokenEmail,
      async (req, res) => {
        try {
          const commentData = req.body;

          // Insert new comment
          const commentResult = await commentsColl.insertOne(commentData);
          //  Increment comment count in posts collection
          if (commentResult.insertedId) {
            await postColl.updateOne(
              { _id: new ObjectId(commentData.postId) },
              { $inc: { Comments: 1 } }
            );
          }
          res.send(commentResult);
        } catch (error) {
          console.error("SERVER ERROR:", error);
          res.status(500).json({ message: "Server Error" });
        }
      }
    );

    //  Get comments by postId
    app.get("/comments/:postId", async (req, res) => {
      try {
        const { postId } = req.params;
        const comments = await commentsColl
          .find({ postId: postId })
          .sort({ createdAt: -1 })
          .toArray();
        res.send(comments);
      } catch (error) {
        console.error("SERVER ERROR:", error);
        res.status(500).json({ message: "Server Error" });
      }
    });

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
      } else if (existingVote.vote === type) {
        await voteColl.deleteOne({ _id: existingVote._id });
        postUpdate =
          type === "up" ? { $inc: { UpVote: -1 } } : { $inc: { DownVote: -1 } };
      } else {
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
        if (result.deletedCount) {
          await commentsColl.deleteMany({postId:id})
        }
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
    app.get("/announcements", async (req, res) => {
      const result = await announcementColl.find().toArray();
      res.send(result);
    });

    // tags get api
    app.get("/tags", async (req, res) => {
      const result = await tagsColl.find().toArray();
      res.send(result);
    });

    // create tag post api

    app.post(
      "/tags-post",
      verifyFirebaseToken,
      verifyTokenEmail,
      verifyAdmin,
      async (req, res) => {
        try {
          const { tag } = req.body;
          if (!tag || typeof tag !== "string" || tag.trim() === "") {
            return res.status(400).json({ message: "Invalid tag" });
          }

          const normalizedTag = tag.trim().toLowerCase();

          // Check if tag already exists
          const existingTag = await tagsColl.findOne({
            tag: normalizedTag,
          });
          if (existingTag) {
            return res.status(409).json({ message: "Tag already exists" });
          }

          // Insert new tag
          const result = await tagsColl.insertOne({
            tag: normalizedTag,
          });

          res.send(result);
        } catch (error) {
          console.error(error);
          res.status(500).json({ message: "Internal server error" });
        }
      }
    );

    // stripe payment api
    app.post(
      "/create-payment-intent",
      verifyFirebaseToken,
      verifyTokenEmail,
      async (req, res) => {
        try {
          const { amount, currency } = req.body;
          // Create a PaymentIntent with the order amount and currency
          const paymentIntent = await stripe.paymentIntents.create({
            amount,
            currency,
            // Add additional fields as needed
            // automatic_payment_methods: {enabled: true},
          });

          // Send publishable key and PaymentIntent details to client
          res.send({
            clientSecret: paymentIntent.client_secret,
          });
        } catch (error) {
          res.status(400).send({ error: error.message });
        }
      }
    );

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
