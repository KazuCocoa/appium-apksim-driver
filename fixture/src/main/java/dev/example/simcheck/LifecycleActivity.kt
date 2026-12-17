package dev.example.simcheck

import android.app.Activity
import android.os.Bundle
import android.widget.Button

/** A non-launcher activity with a value that survives process death. */
class LifecycleActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("lifecycle", MODE_PRIVATE)
        val counter = Button(this).apply {
            contentDescription = "Counter"
            text = prefs.getInt("count", 0).toString()
            setOnClickListener {
                val next = prefs.getInt("count", 0) + 1
                if (prefs.edit().putInt("count", next).commit()) text = next.toString()
            }
        }
        setContentView(counter)
    }
}
