package dev.example.simcheck

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.*
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { Screen() }
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun Screen() {
    var text by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("Ready") }
    Column(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.padding(16.dp)) {
        BasicText(status, Modifier.testTag("status").height(40.dp))
        BasicTextField(text, { text = it }, singleLine = true,
            modifier = Modifier.fillMaxWidth().height(56.dp).testTag("editor")
                .background(Color.LightGray).padding(12.dp))
        BasicText("Submit", Modifier.fillMaxWidth().height(52.dp).testTag("submit")
            .semantics { contentDescription = "Send" }
            .clickable { status = "Sent: $text" }.padding(12.dp))
        LazyColumn(Modifier.fillMaxWidth().height(440.dp).testTag("list")) {
            items(60) { i ->
                BasicText("Row $i", Modifier.fillMaxWidth().height(64.dp).testTag("row$i")
                    .clickable { status = "Selected $i" }.padding(12.dp))
            }
        }
    }
}
